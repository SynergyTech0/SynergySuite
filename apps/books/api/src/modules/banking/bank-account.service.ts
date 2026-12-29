import { Injectable, NotFoundException, BadRequestException } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { CreateBankAccountDto, UpdateBankAccountDto } from './dto/banking.dto';
import { v4 as uuidv4 } from 'uuid';
import { Prisma } from '@prisma/client';

const DEBT_TYPES = ['CREDIT_CARD', 'LINE_OF_CREDIT'];

type BalanceLine = { transactionType: string; amount: Prisma.Decimal | number };

export function lineEffect(line: BalanceLine): Prisma.Decimal {
  const amount = new Prisma.Decimal(line.amount).abs();
  return line.transactionType === 'CREDIT' || line.transactionType === 'DEPOSIT' ? amount : amount.neg();
}

@Injectable()
export class BankAccountService {
  constructor(private readonly prisma: PrismaService) {}

  async create(organizationId: string, dto: CreateBankAccountDto) {
    // Verify GL account exists and is a bank account
    const glAccount = await this.prisma.account.findFirst({
      where: { id: dto.glAccountId, organizationId },
    });

    if (!glAccount) {
      throw new NotFoundException(`GL Account ${dto.glAccountId} not found`);
    }

    const opening = dto.openingBalance || 0;

    return this.prisma.bankAccount.create({
      data: {
        id: uuidv4(),
        organizationId,
        accountName: dto.name,
        accountType: dto.accountType,
        bankName: dto.bankName ?? '',
        accountNumber: dto.accountNumberLast4 ?? '',
        routingNumber: dto.routingNumber,
        accountId: dto.glAccountId,
        currentBalance: DEBT_TYPES.includes(dto.accountType) ? -Math.abs(opening) : opening,
        currency: dto.currency || 'USD',
        isActive: true,
        lastSyncAt: null,
      },
    });
  }

  async findAll(organizationId: string, options: { isActive?: boolean } = {}) {
    const where: any = { organizationId };
    if (options.isActive !== undefined) where.isActive = options.isActive;

    return this.prisma.bankAccount.findMany({
      where,
      include: {
        glAccount: { select: { id: true, accountNumber: true, name: true } },
        _count: { select: { transactions: true } },
      },
      orderBy: { accountName: 'asc' },
    });
  }

  async findById(organizationId: string, id: string) {
    const account = await this.prisma.bankAccount.findFirst({
      where: { id, organizationId },
      include: {
        glAccount: true,
        transactions: {
          orderBy: { transactionDate: 'desc' },
          take: 20,
        },
        reconciliations: {
          orderBy: { periodEnd: 'desc' },
          take: 5,
        },
      },
    });

    if (!account) {
      throw new NotFoundException(`Bank account ${id} not found`);
    }

    return account;
  }

  async update(organizationId: string, id: string, dto: UpdateBankAccountDto) {
    await this.findById(organizationId, id);

    return this.prisma.bankAccount.update({
      where: { id },
      data: {
        accountName: dto.name,
        bankName: dto.bankName,
        isActive: dto.isActive,
      },
    });
  }

  async applyLines(db: Prisma.TransactionClient, bankAccountId: string, lines: BalanceLine[], direction: 1 | -1 = 1) {
    const change = lines.reduce((sum, line) => sum.plus(lineEffect(line)), new Prisma.Decimal(0)).times(direction);
    if (change.isZero()) return;
    await db.bankAccount.updateMany({
      where: { id: bankAccountId, plaidItemId: null, plaidAccessToken: null },
      data: { currentBalance: { increment: change } },
    });
  }

  async getAccountSummary(organizationId: string) {
    const accounts = await this.findAll(organizationId, { isActive: true });

    const summary = {
      totalCash: 0,
      totalCreditCardDebt: 0,
      accounts: accounts.map((acc) => ({
        id: acc.id,
        name: acc.accountName,
        type: acc.accountType,
        balance: acc.currentBalance,
        lastSynced: acc.lastSyncAt,
      })),
    };

    for (const acc of accounts) {
      if (DEBT_TYPES.includes(acc.accountType)) {
        summary.totalCreditCardDebt -= parseFloat(acc.currentBalance.toString());
      } else {
        summary.totalCash += parseFloat(acc.currentBalance.toString());
      }
    }

    return summary;
  }
}
