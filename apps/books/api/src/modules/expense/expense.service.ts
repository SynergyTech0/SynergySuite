import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { Prisma, type ExpenseDetail } from '@prisma/client';
import { v4 as uuidv4 } from 'uuid';
import { PrismaService } from '../../prisma/prisma.service';
import { JournalService } from '../journal/journal.service';
import { JournalSource, JournalType } from '../journal/dto/journal.dto';
import { CreateExpenseDto, ReceiptDto, ReimburseDto, UpdateExpenseDto } from './expense.dto';

export type ExpenseUser = { id: string; email: string; role: string };

export const RECEIPT_LIMIT = 3 * 1024 * 1024;
const RECEIPT_TYPES = ['image/jpeg', 'image/png', 'image/webp', 'image/heic', 'image/heif', 'application/pdf'];
const APPROVERS = ['ADMIN', 'ACCOUNTANT', 'CPA'];
const PAYABLE = { number: '2150', name: 'Employee Reimbursements Payable' };

const listInclude = {
  account: { select: { id: true, accountNumber: true, name: true } },
  vendor: { select: { id: true, name: true } },
  receipt: { select: { fileName: true, mimeType: true, fileSize: true } },
  detail: true,
} satisfies Prisma.ExpenseInclude;

const NO_DETAIL = {
  merchant: null,
  submittedBy: null,
  paidFromAccountId: null,
  reimbursable: false,
  decisionNote: null,
  journalId: null,
  reimbursedAt: null,
  reimbursementJournalId: null,
  reimbursementBatch: null,
};

type Detail = Omit<ExpenseDetail, 'expenseId'>;

const flat = <T extends { detail: Detail | null }>({ detail, ...expense }: T): Omit<T, 'detail'> & Detail => ({
  ...expense,
  ...(detail ?? NO_DETAIL),
});

export const canApprove = (user: ExpenseUser) => APPROVERS.includes(user.role);

@Injectable()
export class ExpenseService {
  private readonly logger = new Logger(ExpenseService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly journals: JournalService,
  ) {}

  async list(organizationId: string, user: ExpenseUser, filters: { status?: string } = {}) {
    const items = await this.prisma.expense.findMany({
      where: {
        organizationId,
        ...(filters.status && { status: filters.status }),
        ...(!canApprove(user) && { createdBy: user.id }),
      },
      include: listInclude,
      orderBy: [{ expenseDate: 'desc' }, { expenseNumber: 'desc' }],
    });
    return { items: items.map(flat), total: items.length, canApprove: canApprove(user) };
  }

  async get(organizationId: string, id: string, user: ExpenseUser) {
    const expense = await this.prisma.expense.findFirst({ where: { id, organizationId }, include: listInclude });
    if (!expense || (!canApprove(user) && expense.createdBy !== user.id)) {
      throw new NotFoundException('Expense not found');
    }
    return flat(expense);
  }

  async receipt(organizationId: string, id: string, user: ExpenseUser) {
    await this.get(organizationId, id, user);
    const receipt = await this.prisma.expenseReceipt.findUnique({ where: { expenseId: id } });
    if (!receipt) throw new NotFoundException('This expense has no receipt');
    return receipt;
  }

  async create(organizationId: string, dto: CreateExpenseDto, user: ExpenseUser) {
    const { detail, ...data } = await this.fields(organizationId, dto);
    const receipt = dto.receipt ? this.readReceipt(dto.receipt) : undefined;
    for (let attempt = 0; ; attempt++) {
      try {
        const expense = await this.prisma.expense.create({
          data: {
            ...data,
            id: uuidv4(),
            organizationId,
            expenseNumber: await this.nextNumber(organizationId),
            status: 'SUBMITTED',
            createdBy: user.id,
            detail: { create: { ...detail, submittedBy: user.email } },
            ...(receipt && { receipt: { create: receipt } }),
          },
          include: listInclude,
        });
        await this.audit(organizationId, expense.id, 'SUBMIT', user);
        return flat(expense);
      } catch (e) {
        if (attempt < 3 && e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') continue;
        throw e;
      }
    }
  }

  async update(organizationId: string, id: string, dto: UpdateExpenseDto, user: ExpenseUser) {
    const current = await this.get(organizationId, id, user);
    if (!['SUBMITTED', 'REJECTED'].includes(current.status)) {
      throw new BadRequestException('Only expenses waiting for approval can be changed');
    }
    const { detail, ...data } = await this.fields(organizationId, dto);
    const receipt = dto.receipt ? this.readReceipt(dto.receipt) : undefined;
    await this.prisma.$transaction(async (tx) => {
      const { count } = await tx.expense.updateMany({
        where: { id, organizationId, status: current.status },
        data: { ...data, status: 'SUBMITTED', approvedBy: null, approvedAt: null },
      });
      if (!count) throw new ConflictException('This expense was just changed by someone else. Reload and try again.');
      await this.setDetail(tx, id, { ...detail, decisionNote: null });
      if (receipt || dto.removeReceipt) await tx.expenseReceipt.deleteMany({ where: { expenseId: id } });
      if (receipt) await tx.expenseReceipt.create({ data: { ...receipt, expenseId: id } });
    });
    await this.audit(organizationId, id, 'UPDATE', user);
    return this.get(organizationId, id, user);
  }

  async remove(organizationId: string, id: string, user: ExpenseUser) {
    await this.get(organizationId, id, user);
    const { count } = await this.prisma.expense.deleteMany({
      where: { id, organizationId, status: { in: ['DRAFT', 'SUBMITTED', 'REJECTED'] } },
    });
    if (!count) throw new BadRequestException('An approved expense is in the ledger. Undo the approval first.');
    await this.audit(organizationId, id, 'DELETE', user);
    return { ok: true };
  }

  async approve(organizationId: string, id: string, user: ExpenseUser) {
    this.mustApprove(user);
    const expense = await this.get(organizationId, id, user);
    if (!expense.accountId) throw new BadRequestException('Pick an expense account before approving');
    const creditAccountId = expense.reimbursable
      ? await this.reimbursementsPayable(organizationId)
      : expense.paidFromAccountId;
    if (!creditAccountId) throw new BadRequestException('Pick the account this expense was paid from before approving');

    await this.claim(
      organizationId,
      id,
      'SUBMITTED',
      { status: 'APPROVED', approvedBy: user.email, approvedAt: new Date() },
      { decisionNote: null },
    );
    const text = `${expense.expenseNumber} ${expense.merchant || expense.description}`;
    const journalId = await this.post(
      organizationId,
      {
        date: expense.expenseDate.toISOString(),
        reference: expense.expenseNumber,
        description: text,
        debit: expense.accountId,
        credit: creditAccountId,
        amount: Number(expense.amount),
      },
      user,
      () => this.prisma.expense.update({ where: { id }, data: { status: 'SUBMITTED', approvedBy: null, approvedAt: null } }),
    );
    await this.setDetail(this.prisma, id, { journalId });
    await this.audit(organizationId, id, 'APPROVE', user);
    return this.get(organizationId, id, user);
  }

  async reject(organizationId: string, id: string, reason: string, user: ExpenseUser) {
    this.mustApprove(user);
    await this.get(organizationId, id, user);
    await this.claim(
      organizationId,
      id,
      'SUBMITTED',
      { status: 'REJECTED', approvedBy: user.email, approvedAt: new Date() },
      { decisionNote: reason },
    );
    await this.audit(organizationId, id, 'REJECT', user, reason);
    return this.get(organizationId, id, user);
  }

  async undoApproval(organizationId: string, id: string, user: ExpenseUser) {
    this.mustApprove(user);
    const expense = await this.get(organizationId, id, user);
    if (expense.reimbursedAt) throw new BadRequestException('This expense was already reimbursed');
    if (expense.journalId) {
      const matched = await this.prisma.bankTransaction.count({ where: { matchedJournalId: expense.journalId } });
      if (matched) throw new BadRequestException('A bank line is matched to this expense, so its approval stays');
    }
    await this.claim(
      organizationId,
      id,
      'APPROVED',
      { status: 'SUBMITTED', approvedBy: null, approvedAt: null },
      { journalId: null },
    );
    if (expense.journalId) {
      try {
        await this.journals.reverse(
          organizationId,
          expense.journalId,
          expense.expenseDate,
          `Approval undone for ${expense.expenseNumber}`,
          user.id,
        );
      } catch (e) {
        await this.prisma.expense.update({
          where: { id },
          data: { status: 'APPROVED', approvedBy: expense.approvedBy, approvedAt: expense.approvedAt },
        });
        await this.setDetail(this.prisma, id, { journalId: expense.journalId });
        throw e;
      }
    }
    await this.audit(organizationId, id, 'UPDATE', user, 'Approval undone');
    return this.get(organizationId, id, user);
  }

  async reimburse(organizationId: string, dto: ReimburseDto, user: ExpenseUser) {
    this.mustApprove(user);
    const ids = [...new Set(dto.ids)];
    await this.moneyAccount(organizationId, dto.paidFromAccountId);
    const approved = { organizationId, id: { in: ids }, status: 'APPROVED' };
    const owed = { reimbursable: true, reimbursedAt: null };
    const expenses = await this.prisma.expense.findMany({ where: { ...approved, detail: owed } });
    if (expenses.length !== ids.length) {
      throw new BadRequestException('Some of these expenses are not approved or were already reimbursed');
    }
    const payable = await this.reimbursementsPayable(organizationId);
    const batch = `RB-${dto.date}-${uuidv4().slice(0, 6)}`;
    const total = expenses.reduce((s, e) => s + Math.round(Number(e.amount) * 100), 0) / 100;

    await this.prisma.$transaction(async (tx) => {
      const held = await tx.expense.updateMany({ where: approved, data: { updatedAt: new Date() } });
      const { count } = await tx.expenseDetail.updateMany({
        where: { expenseId: { in: ids }, ...owed },
        data: { reimbursedAt: new Date(`${dto.date}T00:00:00Z`), reimbursementBatch: batch },
      });
      if (held.count !== ids.length || count !== ids.length) throw new ConflictException('These expenses were just changed. Reload and try again.');
    });
    const release = () =>
      this.prisma.expenseDetail.updateMany({
        where: { reimbursementBatch: batch },
        data: { reimbursedAt: null, reimbursementBatch: null },
      });
    const journalId = await this.post(
      organizationId,
      {
        date: dto.date,
        reference: batch,
        description: `Reimbursed ${expenses.map((e) => e.expenseNumber).join(', ')}`.slice(0, 500),
        debit: payable,
        credit: dto.paidFromAccountId,
        amount: total,
      },
      user,
      release,
    );
    await this.prisma.expenseDetail.updateMany({
      where: { reimbursementBatch: batch },
      data: { reimbursementJournalId: journalId },
    });
    for (const e of expenses) await this.audit(organizationId, e.id, 'POST', user, `Reimbursed in ${batch}`);
    return { batch, reimbursed: expenses.length, total, journalId };
  }

  private mustApprove(user: ExpenseUser) {
    if (!canApprove(user)) throw new ForbiddenException('Only an admin or accountant can do this');
  }

  private async claim(
    organizationId: string,
    id: string,
    from: string,
    data: Prisma.ExpenseUpdateManyMutationInput,
    detail: Partial<Detail>,
  ) {
    await this.prisma.$transaction(async (tx) => {
      const { count } = await tx.expense.updateMany({ where: { id, organizationId, status: from }, data });
      if (!count) {
        throw new ConflictException(
          from === 'SUBMITTED' ? 'This expense is no longer waiting for approval' : 'This expense is not approved',
        );
      }
      if (from === 'APPROVED') {
        const current = await tx.expenseDetail.findUnique({ where: { expenseId: id } });
        if (current?.reimbursedAt) throw new BadRequestException('This expense was already reimbursed');
      }
      await this.setDetail(tx, id, detail);
    });
  }

  private setDetail(db: Prisma.TransactionClient, expenseId: string, detail: Partial<Detail>) {
    return db.expenseDetail.upsert({ where: { expenseId }, create: { expenseId, ...detail }, update: detail });
  }

  private async post(
    organizationId: string,
    entry: { date: string; reference: string; description: string; debit: string; credit: string; amount: number },
    user: ExpenseUser,
    undo: () => Promise<unknown>,
  ): Promise<string> {
    let journalId: string | undefined;
    try {
      const journal = await this.journals.create(
        organizationId,
        {
          date: entry.date,
          type: JournalType.GENERAL,
          source: JournalSource.PAYMENT,
          reference: entry.reference,
          description: entry.description,
          lines: [
            { accountId: entry.debit, debit: entry.amount, description: entry.description },
            { accountId: entry.credit, credit: entry.amount, description: entry.description },
          ],
        },
        user.id,
      );
      journalId = journal.id;
      await this.journals.post(organizationId, journalId);
      return journalId;
    } catch (e) {
      if (journalId) {
        await this.journals
          .delete(organizationId, journalId)
          .catch((err) => this.logger.error(`Draft journal ${journalId} was left behind: ${(err as Error).message}`));
      }
      await undo();
      throw e;
    }
  }

  private async fields(organizationId: string, dto: CreateExpenseDto) {
    const account = await this.prisma.account.findFirst({
      where: { id: dto.accountId, organizationId, isActive: true, accountType: { in: ['EXPENSE', 'ASSET'] } },
    });
    if (!account) throw new BadRequestException('Pick an active expense account');
    if (!dto.reimbursable) {
      if (!dto.paidFromAccountId) throw new BadRequestException('Pick the account this was paid from');
      const from = await this.moneyAccount(organizationId, dto.paidFromAccountId);
      if (from.id === account.id) throw new BadRequestException('The expense account and the paid-from account must differ');
    }
    if (dto.vendorId) {
      const vendor = await this.prisma.vendor.findFirst({ where: { id: dto.vendorId, organizationId } });
      if (!vendor) throw new BadRequestException('Vendor not found');
    }
    const merchant = dto.merchant.trim();
    if (!merchant) throw new BadRequestException('Say where the money was spent');
    return {
      expenseDate: this.day(dto.expenseDate),
      amount: dto.amount,
      description: merchant,
      accountId: account.id,
      vendorId: dto.vendorId ?? null,
      notes: dto.notes?.trim() || null,
      detail: {
        merchant,
        reimbursable: dto.reimbursable,
        paidFromAccountId: dto.reimbursable ? null : (dto.paidFromAccountId ?? null),
      },
    };
  }

  private day(value: string): Date {
    const date = new Date(`${value}T00:00:00Z`);
    if (Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== value) {
      throw new BadRequestException(`${value} is not a real date`);
    }
    return date;
  }

  private async moneyAccount(organizationId: string, id: string) {
    const account = await this.prisma.account.findFirst({
      where: { id, organizationId, isActive: true, accountType: { in: ['ASSET', 'LIABILITY', 'EQUITY'] } },
    });
    if (!account) throw new BadRequestException('Pick a bank or card account to pay from');
    return account;
  }

  private readReceipt(dto: ReceiptDto) {
    if (!RECEIPT_TYPES.includes(dto.mimeType)) throw new BadRequestException('Receipts can be a photo or a PDF');
    const data = Buffer.from(dto.base64, 'base64');
    if (!data.length) throw new BadRequestException('That receipt file is empty');
    if (data.length > RECEIPT_LIMIT) throw new BadRequestException('Receipts can be up to 3 MB');
    return { fileName: dto.fileName, mimeType: dto.mimeType, fileSize: data.length, data };
  }

  private async nextNumber(organizationId: string): Promise<string> {
    const prefix = `EXP-${new Date().getFullYear()}-`;
    const last = await this.prisma.expense.findFirst({
      where: { organizationId, expenseNumber: { startsWith: prefix } },
      orderBy: { expenseNumber: 'desc' },
      select: { expenseNumber: true },
    });
    const next = last ? parseInt(last.expenseNumber.slice(prefix.length), 10) + 1 : 1;
    return `${prefix}${String(next).padStart(5, '0')}`;
  }

  private async reimbursementsPayable(organizationId: string): Promise<string> {
    const found = await this.prisma.account.findFirst({ where: { organizationId, name: PAYABLE.name, isActive: true } });
    if (found) return found.id;
    const taken = await this.prisma.account.findMany({
      where: { organizationId, accountNumber: { startsWith: '21' } },
      select: { accountNumber: true },
    });
    const used = new Set(taken.map((a) => a.accountNumber));
    let n = Number(PAYABLE.number);
    while (used.has(String(n))) n++;
    const created = await this.prisma.account.create({
      data: {
        id: uuidv4(),
        organizationId,
        accountNumber: String(n),
        name: PAYABLE.name,
        accountType: 'LIABILITY',
        accountSubtype: 'CURRENT_LIABILITY',
        normalBalance: 'CREDIT',
        description: 'Expenses people paid themselves and are owed back',
        isActive: true,
      },
    });
    return created.id;
  }

  private audit(
    organizationId: string,
    entityId: string,
    actionType: 'SUBMIT' | 'UPDATE' | 'DELETE' | 'APPROVE' | 'REJECT' | 'POST',
    user: ExpenseUser,
    notes?: string,
  ) {
    return this.prisma.auditTrailEntry.create({
      data: { organizationId, actionType, entityType: 'Expense', entityId, userId: user.id, userEmail: user.email, notes },
    });
  }
}
