import { Injectable, Logger, NotFoundException, BadRequestException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { Decimal } from '@prisma/client/runtime/library';
import { v4 as uuidv4 } from 'uuid';
import { addDays } from 'date-fns';
import { PrismaService } from '../../prisma/prisma.service';
import { InvoiceService } from '../customer/invoice.service';
import { ConvertEstimateDto, CreateEstimateDto, QuoteDefaultsDto, UpdateEstimateStatusDto } from './dto/create-estimate.dto';
import { mergeQuoteDefaults, QuoteDefaults } from './quote-defaults';

@Injectable()
export class EstimateService {
  private readonly logger = new Logger(EstimateService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly invoices: InvoiceService,
  ) {}

  async getDefaults(organizationId: string): Promise<QuoteDefaults> {
    const org = await this.prisma.organization.findUnique({
      where: { id: organizationId },
      select: { settings: true },
    });
    if (!org) throw new NotFoundException('Organization not found');
    return mergeQuoteDefaults(org.settings);
  }

  async updateDefaults(organizationId: string, dto: QuoteDefaultsDto): Promise<QuoteDefaults> {
    const org = await this.prisma.organization.findUnique({
      where: { id: organizationId },
      select: { settings: true },
    });
    if (!org) throw new NotFoundException('Organization not found');
    const settings =
      org.settings && typeof org.settings === 'object' && !Array.isArray(org.settings)
        ? (org.settings as Record<string, unknown>)
        : {};
    const current = mergeQuoteDefaults(settings);
    const next: QuoteDefaults = { ...current };
    for (const [key, value] of Object.entries(dto)) {
      if (value !== undefined && key in current) (next as Record<string, unknown>)[key] = value;
    }
    await this.prisma.organization.update({
      where: { id: organizationId },
      data: { settings: { ...settings, quoteDefaults: next } as Prisma.InputJsonObject },
    });
    return next;
  }

  async createEstimate(organizationId: string, dto: CreateEstimateDto, createdBy?: string) {
    const customer = await this.prisma.customer.findUnique({
      where: { id: dto.customerId },
    });

    if (!customer || customer.organizationId !== organizationId) {
      throw new NotFoundException(`Customer not found`);
    }

    const expiry = new Date(dto.expiryDate);
    const issued = new Date(dto.estimateDate);
    if (expiry < issued) throw new BadRequestException('Valid-through date is before the quote date.');

    const estimateNumber = await this.nextEstimateNumber(organizationId, issued);

    let subtotal = new Decimal(0);
    const lineItems = dto.lineItems.map((item, index) => {
      const amount = new Decimal(item.quantity).times(new Decimal(item.unitPrice));
      subtotal = subtotal.plus(amount);
      return {
        description: item.description,
        quantity: item.quantity,
        unitPrice: item.unitPrice,
        amount: amount.toNumber(),
        lineNumber: index + 1,
      };
    });

    if (subtotal.isNegative()) throw new BadRequestException('A quote total cannot be below zero.');

    const tax = subtotal.times(new Decimal(dto.taxRate ?? 0).dividedBy(100)).toDecimalPlaces(2);
    const total = subtotal.plus(tax);

    const estimate = await this.prisma.estimate.create({
      data: {
        id: uuidv4(),
        organizationId,
        customerId: dto.customerId,
        estimateNumber,
        estimateDate: issued,
        expiryDate: expiry,
        subject: dto.subject || '',
        description: dto.description,
        notes: dto.notes,
        terms: dto.terms,
        currency: dto.currency || 'USD',
        subtotal: subtotal.toNumber(),
        tax: tax.toNumber(),
        total: total.toNumber(),
        createdBy: createdBy || 'system',
        lineItems: {
          createMany: {
            data: lineItems,
          },
        },
      },
      include: {
        lineItems: { orderBy: { lineNumber: 'asc' } },
        customer: true,
      },
    });

    this.logger.log(`Estimate ${estimateNumber} created for organization ${organizationId}`);
    return estimate;
  }

  async getEstimate(organizationId: string, estimateId: string) {
    const estimate = await this.prisma.estimate.findUnique({
      where: { id: estimateId },
      include: {
        lineItems: { orderBy: { lineNumber: 'asc' } },
        customer: true,
      },
    });

    if (!estimate || estimate.organizationId !== organizationId) {
      throw new NotFoundException(`Estimate not found`);
    }

    return estimate;
  }

  async getEstimates(organizationId: string, filters?: { customerId?: string; status?: string }) {
    return this.prisma.estimate.findMany({
      where: {
        organizationId,
        ...(filters?.customerId && { customerId: filters.customerId }),
        ...(filters?.status && { status: filters.status as any }),
      },
      include: {
        lineItems: { orderBy: { lineNumber: 'asc' } },
        customer: true,
      },
      orderBy: { createdAt: 'desc' },
    });
  }

  async convertToInvoice(organizationId: string, estimateId: string, dto: ConvertEstimateDto = {}) {
    const estimate = await this.getEstimate(organizationId, estimateId);

    if (estimate.status === 'CONVERTED') {
      throw new BadRequestException('Estimate already converted to invoice');
    }
    if (estimate.status === 'REJECTED' || estimate.status === 'EXPIRED') {
      throw new BadRequestException(`A ${estimate.status.toLowerCase()} quote cannot become an invoice.`);
    }

    const claimed = await this.prisma.estimate.updateMany({
      where: { id: estimateId, organizationId, status: estimate.status },
      data: { status: 'CONVERTED', convertedAt: new Date() },
    });
    if (claimed.count !== 1) throw new BadRequestException('The quote changed while converting. Try again.');

    const defaults = mergeQuoteDefaults(
      (await this.prisma.organization.findUnique({ where: { id: organizationId }, select: { settings: true } }))?.settings,
    );
    const netDays = dto.netDays ?? defaults.netDays;
    const invoiceDate = dto.invoiceDate ? new Date(dto.invoiceDate) : new Date();
    const subtotal = new Decimal(estimate.subtotal);
    const taxRate = subtotal.isZero() ? 0 : new Decimal(estimate.tax).dividedBy(subtotal).times(100).toDecimalPlaces(4).toNumber();

    try {
      const invoice = await this.invoices.create(organizationId, {
        customerId: estimate.customerId,
        invoiceDate: invoiceDate.toISOString(),
        dueDate: addDays(invoiceDate, netDays).toISOString(),
        terms: netDays === 0 ? 'Due on receipt' : `Net ${netDays}`,
        memo: `From quote ${estimate.estimateNumber}`,
        lines: estimate.lineItems.map((item) => ({
          description: item.description,
          quantity: Number(item.quantity),
          unitPrice: Number(item.unitPrice),
          taxRate,
        })),
      });

      await this.prisma.estimate.update({
        where: { id: estimateId },
        data: { convertedToInvoiceId: invoice.id },
      });

      this.logger.log(`Estimate ${estimate.estimateNumber} converted to invoice ${invoice.invoiceNumber}`);
      return invoice;
    } catch (err) {
      await this.prisma.estimate.update({
        where: { id: estimateId },
        data: { status: estimate.status, convertedAt: null },
      });
      throw err;
    }
  }

  async updateEstimateStatus(organizationId: string, estimateId: string, dto: UpdateEstimateStatusDto) {
    const estimate = await this.getEstimate(organizationId, estimateId);
    if (estimate.status === 'CONVERTED') {
      throw new BadRequestException('This quote is already an invoice.');
    }
    const status = dto.status;

    return this.prisma.estimate.update({
      where: { id: estimate.id },
      data: {
        status: status as any,
        ...(status === 'SENT' && !estimate.sentAt && { sentAt: new Date() }),
        ...(status === 'VIEWED' && { viewedAt: new Date() }),
        ...(status === 'ACCEPTED' && { acceptedAt: new Date(), acceptedBy: dto.acceptedBy || null }),
      },
      include: { lineItems: { orderBy: { lineNumber: 'asc' } }, customer: true },
    });
  }

  async deleteEstimate(organizationId: string, estimateId: string) {
    const estimate = await this.getEstimate(organizationId, estimateId);

    if (estimate.status === 'CONVERTED') {
      throw new BadRequestException('Cannot delete converted estimate');
    }

    await this.prisma.estimate.delete({
      where: { id: estimateId },
    });

    this.logger.log(`Estimate ${estimate.estimateNumber} deleted`);
  }

  private async nextEstimateNumber(organizationId: string, issued: Date): Promise<string> {
    const prefix = `Q-${issued.getFullYear()}-`;
    const last = await this.prisma.estimate.findFirst({
      where: { organizationId, estimateNumber: { startsWith: prefix } },
      orderBy: { estimateNumber: 'desc' },
      select: { estimateNumber: true },
    });
    const sequence = last ? parseInt(last.estimateNumber.slice(prefix.length), 10) + 1 : 1;
    return `${prefix}${String(Number.isFinite(sequence) ? sequence : 1).padStart(5, '0')}`;
  }
}
