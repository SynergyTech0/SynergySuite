import { Injectable } from '@nestjs/common';
import { Prisma, type EfileFiling } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { readSplit } from '../banking/bank-split';
import { vendorKey } from '../banking/bank-text';
import { toStatement } from '../payroll/lib/statement';
import { PrismaPayrollStore } from '../payroll/payroll.store';
import { toCents } from './lib/figure';
import type { FilingRecord, FilingState, FilingSystem } from './lib/filing-steps';
import type { LedgerAccount, LedgerEntry } from './lib/ledger';
import type { ImportedPay } from './lib/pay-import';
import type { EfileStore, ProfileKind, StoredAnswer, StoredFiling, StoredProfile, VendorPaymentRow } from './lib/store';
import { isWageAccount } from './lib/wages';

const day = (d: Date): string => d.toISOString().slice(0, 10);
const cents = (d: Prisma.Decimal): number => toCents(d.toFixed(4));
const json = (v: unknown): Prisma.InputJsonValue => v as Prisma.InputJsonValue;

const toFiling = (f: EfileFiling): StoredFiling => ({
  id: f.id,
  form: f.form,
  year: f.year,
  quarter: f.quarter,
  system: f.system as FilingSystem,
  state: f.state as FilingState,
  contentHash: f.contentHash,
  gaps: f.gaps,
  content: f.content,
  approval: f.approval as unknown as FilingRecord['approval'],
  receipt: f.receipt,
  note: f.note,
  createdBy: f.createdBy,
  createdAt: f.createdAt.toISOString(),
});

@Injectable()
export class PrismaEfileStore implements EfileStore {
  private readonly payroll: PrismaPayrollStore;

  constructor(private readonly prisma: PrismaService) {
    this.payroll = new PrismaPayrollStore(prisma);
  }

  async organization(org: string): Promise<{ name: string; fiscalYearEnd: number }> {
    return this.prisma.organization.findUniqueOrThrow({ where: { id: org }, select: { name: true, fiscalYearEnd: true } });
  }

  async vendors(org: string): Promise<{ id: string; name: string }[]> {
    return this.prisma.vendor.findMany({ where: { organizationId: org }, select: { id: true, name: true }, orderBy: { name: 'asc' } });
  }

  async payments(org: string, year: number): Promise<VendorPaymentRow[]> {
    const during = { gte: new Date(`${year}-01-01T00:00:00Z`), lt: new Date(`${year + 1}-01-01T00:00:00Z`) };
    const [bills, vendorPayments, expenses, bankLines, chart, { settings }] = await Promise.all([
      this.prisma.billPayment.findMany({
        where: { paymentId: null, bill: { organizationId: org, status: { not: 'VOID' } }, OR: [{ paymentDate: during }, { paymentDate: null, createdAt: during }] },
        include: { bill: { select: { vendorId: true, billNumber: true } } },
      }),
      this.prisma.vendorPayment.findMany({ where: { organizationId: org, paymentDate: during } }),
      this.prisma.expense.findMany({
        where: { organizationId: org, status: { in: ['APPROVED', 'POSTED'] }, expenseDate: during, OR: [{ detail: null }, { detail: { reimbursable: false } }] },
        include: { detail: { select: { paidFromAccountId: true, merchant: true } } },
      }),
      this.prisma.bankTransaction.findMany({
        where: {
          bankAccount: { organizationId: org },
          transactionDate: during,
          transactionType: 'DEBIT',
          matchedJournal: { sourceType: 'BANK_FEED', status: 'POSTED', reversedByJournalId: null },
          OR: [{ vendorId: { not: null } }, { categoryAccount: { accountType: 'EXPENSE' } }],
        },
        include: { bankAccount: { select: { accountType: true } } },
      }),
      this.prisma.account.findMany({ where: { organizationId: org, accountType: 'EXPENSE' }, select: { id: true, accountNumber: true, name: true } }),
      this.payroll.settings(org),
    ]);
    const paidFrom = expenses.map((e) => e.detail?.paidFromAccountId).filter((id): id is string => !!id);
    const expenseAccounts = new Set(chart.map((a) => a.id));
    const wageAccounts = new Set(chart.filter((a) => isWageAccount(a, settings?.accounts?.wagesExpense)).map((a) => a.id));
    const isWages = (accountId: string | null): boolean => !!accountId && wageAccounts.has(accountId);
    const shares = (t: (typeof bankLines)[number]): { cents: number; wages: boolean }[] => {
      const parts = readSplit(t.metadata)?.parts.filter((p) => expenseAccounts.has(p.accountId));
      if (!parts) return [{ cents: Math.abs(cents(t.amount)), wages: isWages(t.categoryAccountId) }];
      const groups = t.vendorId ? [{ parts, wages: false }] : [false, true].map((wages) => ({ parts: parts.filter((p) => isWages(p.accountId) === wages), wages }));
      return groups.map((g) => ({ cents: g.parts.reduce((sum, p) => sum + p.cents, 0), wages: g.wages }));
    };
    const cards = new Set((await this.prisma.account.findMany({ where: { organizationId: org, id: { in: paidFrom }, accountType: 'LIABILITY' }, select: { id: true } })).map((a) => a.id));
    return [
      ...bills.map((p): VendorPaymentRow => ({ kind: 'bill-payment', id: p.id, vendorId: p.bill.vendorId, merchant: '', date: day(p.paymentDate ?? p.createdAt), cents: cents(p.amount), method: p.paymentMethod, fromCardAccount: false, label: `Bill ${p.bill.billNumber}` })),
      ...vendorPayments.map((p): VendorPaymentRow => ({ kind: 'vendor-payment', id: p.id, vendorId: p.vendorId, merchant: '', date: day(p.paymentDate), cents: cents(p.amount), method: p.paymentMethod, fromCardAccount: false, label: p.reference ?? 'Payment' })),
      ...expenses.map((e): VendorPaymentRow => ({
        kind: 'expense',
        id: e.id,
        vendorId: e.vendorId,
        merchant: vendorKey(e.detail?.merchant ?? e.description) ?? e.detail?.merchant ?? e.description,
        date: day(e.expenseDate),
        cents: cents(e.amount.mul(e.exchangeRate)),
        method: null,
        fromCardAccount: cards.has(e.detail?.paidFromAccountId ?? ''),
        label: `${e.expenseNumber} ${e.description}`,
        wages: isWages(e.accountId),
      })),
      ...bankLines.flatMap((t) => shares(t).filter((s) => s.cents > 0).map((s): VendorPaymentRow => ({
        kind: 'bank-line',
        id: t.id,
        vendorId: t.vendorId,
        merchant: (vendorKey(t.description ?? '') ?? t.description) || t.merchantName || 'No description',
        date: day(t.transactionDate),
        cents: s.cents,
        method: t.originalDescription ?? t.description,
        fromCardAccount: t.bankAccount.accountType === 'CREDIT_CARD',
        label: t.description ?? '',
        wages: s.wages,
      }))),
    ].sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id));
  }

  async bankLinesInReview(org: string, year: number): Promise<number> {
    return this.prisma.bankTransaction.count({
      where: {
        bankAccount: { organizationId: org },
        transactionType: 'DEBIT',
        status: 'UNMATCHED',
        transactionDate: { gte: new Date(`${year}-01-01T00:00:00Z`), lt: new Date(`${year + 1}-01-01T00:00:00Z`) },
      },
    });
  }

  async accounts(org: string): Promise<LedgerAccount[]> {
    const rows = await this.prisma.account.findMany({ where: { organizationId: org }, select: { id: true, accountNumber: true, name: true, accountType: true }, orderBy: { accountNumber: 'asc' } });
    return rows.map((a) => ({ id: a.id, number: a.accountNumber, name: a.name, type: a.accountType }));
  }

  async entries(org: string, year: number): Promise<LedgerEntry[]> {
    const rows = await this.prisma.journalLine.findMany({
      where: { journal: { organizationId: org, status: 'POSTED', journalDate: { lt: new Date(`${year + 1}-01-01T00:00:00Z`) } } },
      select: { id: true, accountId: true, debit: true, credit: true, description: true, journal: { select: { journalDate: true, journalNumber: true, sourceType: true, description: true } } },
      orderBy: [{ journal: { journalDate: 'asc' } }, { id: 'asc' }],
    });
    return rows.map((l) => ({
      id: l.id,
      accountId: l.accountId,
      date: day(l.journal.journalDate),
      debit: cents(l.debit),
      credit: cents(l.credit),
      closing: l.journal.sourceType === 'CLOSING',
      label: `${l.journal.journalNumber} ${l.description ?? l.journal.description ?? ''}`.trim(),
    }));
  }

  async profiles(org: string, kind: ProfileKind): Promise<StoredProfile[]> {
    const rows = await this.prisma.efileProfile.findMany({ where: { organizationId: org, kind }, orderBy: { subjectId: 'asc' } });
    return rows.map((p) => ({ kind, subjectId: p.subjectId, data: p.data as Record<string, unknown>, secret: p.secret, updatedBy: p.updatedBy }));
  }

  async saveProfile(org: string, p: StoredProfile): Promise<void> {
    const values = { data: json(p.data), secret: p.secret, updatedBy: p.updatedBy };
    await this.prisma.efileProfile.upsert({
      where: { organizationId_kind_subjectId: { organizationId: org, kind: p.kind, subjectId: p.subjectId } },
      create: { organizationId: org, kind: p.kind, subjectId: p.subjectId, ...values },
      update: values,
    });
  }

  async answers(org: string, topics: string[]): Promise<StoredAnswer[]> {
    const rows = await this.prisma.efileAnswer.findMany({ where: { organizationId: org, topic: { in: topics } } });
    return rows.map((a) => ({ topic: a.topic, subject: a.subject, value: a.value, setBy: a.setBy }));
  }

  async saveAnswer(org: string, a: StoredAnswer): Promise<void> {
    const values = { value: a.value === null ? Prisma.DbNull : json(a.value), setBy: a.setBy };
    await this.prisma.efileAnswer.upsert({
      where: { organizationId_topic_subject: { organizationId: org, topic: a.topic, subject: a.subject } },
      create: { organizationId: org, topic: a.topic, subject: a.subject, ...values },
      update: values,
    });
  }

  async pay(org: string, year: number): Promise<ImportedPay[]> {
    const [imported, run] = await Promise.all([
      this.prisma.efilePaycheck.findMany({ where: { organizationId: org, payDate: { gte: `${year}-01-01`, lte: `${year}-12-31` } }, orderBy: [{ payDate: 'asc' }, { id: 'asc' }] }),
      this.payroll.checksInYear(org, year, ['paid']),
    ]);
    return [...imported.map((r) => r.data as unknown as ImportedPay), ...run.map(toStatement)].sort((a, b) => a.payDate.localeCompare(b.payDate));
  }

  async replacePay(org: string, dates: string[], statements: ImportedPay[], by: string): Promise<void> {
    await this.prisma.$transaction([
      this.prisma.efilePaycheck.deleteMany({ where: { organizationId: org, payDate: { in: dates } } }),
      this.prisma.efilePaycheck.createMany({ data: statements.map((s) => ({ organizationId: org, id: s.id, payDate: s.payDate, data: json(s), importedBy: by })) }),
    ]);
  }

  async filings(org: string, year: number): Promise<StoredFiling[]> {
    return (await this.prisma.efileFiling.findMany({ where: { organizationId: org, year }, orderBy: { createdAt: 'desc' } })).map(toFiling);
  }

  async filing(org: string, id: string): Promise<StoredFiling | null> {
    const row = await this.prisma.efileFiling.findFirst({ where: { id, organizationId: org } });
    return row && toFiling(row);
  }

  async addFiling(org: string, f: Omit<StoredFiling, 'id' | 'createdAt'>): Promise<StoredFiling> {
    const { approval, ...rest } = f;
    return toFiling(await this.prisma.efileFiling.create({ data: { ...rest, approval: approval ? json(approval) : Prisma.DbNull, organizationId: org } }));
  }

  async changeFiling(org: string, id: string, from: FilingState, next: FilingRecord, note?: string): Promise<boolean> {
    const { approval, ...rest } = next;
    const { count } = await this.prisma.efileFiling.updateMany({
      where: { id, organizationId: org, state: from },
      data: { ...rest, approval: approval ? json(approval) : Prisma.DbNull, ...(note === undefined ? {} : { note }) },
    });
    return count === 1;
  }
}
