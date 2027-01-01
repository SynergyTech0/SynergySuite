import { BadRequestException, ConflictException, HttpException, Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { AccountService } from '../account/account.service';
import { AccountSubType, AccountType, NormalBalance } from '../account/dto/account.dto';
import { BankAutoCategorizeService, type Suggestion } from '../banking/bank-autocat.service';
import { homeBillFor, readHomeOffice, readSplit, type SplitPart } from '../banking/bank-split';
import { cleanText } from '../banking/bank-text';
import { BankTransactionService } from '../banking/bank-transaction.service';
import { vendorName } from '../banking/vendor-name';
import { Filings, type FormName, type Person } from '../efile/lib/filings';
import { isWageAccount } from '../efile/lib/wages';
import { rulesFor, type YearRules } from '../efile/lib/rules';
import { OFFICIAL_FORMS } from '../efile/lib/official-forms';
import type { Figure } from '../efile/lib/figure';
import type { StoredFiling } from '../efile/lib/store';
import type { W2 } from '../efile/lib/w2';
import type { ImportedPay } from '../efile/lib/pay-import';
import type { ExpenseUser } from '../expense/expense.service';
import { JournalSource, JournalType } from '../journal/dto/journal.dto';
import { JournalService } from '../journal/journal.service';
import { ReceiptInboxService } from '../receipt-inbox/receipt-inbox.service';
import { VendorService } from '../vendor/vendor.service';
import { drawAccount, MEALS, mealsAccount, NOT_DEDUCTIBLE, notDeductibleAccount, settleReceipt, splitParts, treatmentOf, writeOff, type ChartAccount, type ReceiptPart } from './lib/receipt-items';
import { guessReturnLine } from './lib/return-lines';
import {
  checkItems,
  dollars,
  findTaxPayments,
  merchantItems,
  payeeItems,
  proofItems,
  questionItems,
  samePerson,
  sealed,
  type FormFacts,
  type ReviewItem,
  type Section,
  type SpendLine,
} from './lib/review';
import { ReceiptReaderService } from './receipt-reader.service';

export type Accepted = { id: string; seal?: string; value?: unknown };
export type ReturnRow = {
  form: FormName | 'CD-405';
  quarter: number;
  title: string;
  due: string;
  state: 'waiting' | StoredFiling['state'];
  gaps: string[];
  owedCents: number | null;
  official: boolean;
  note?: string;
};
export type LastRun = { at: string; posted: { id: string; label: string; account: string; cents: number }[]; attached: number; prepared: string[] };

const BOOKS: Person = { userId: 'books', name: 'Books', role: 'SYSTEM' };
const AUTO_POST = 'reviewAutoPost';
const cents = (v: unknown) => Math.round(Math.abs(Number(v ?? 0)) * 100);
const day = (d: Date) => d.toISOString().slice(0, 10);
const fields = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
const reason = (e: unknown) => (e instanceof HttpException ? e.message : (e as Error).message || 'It could not be saved, so try it again');

const WHY: Record<string, string> = {
  person: 'Paid to a person, so say what it was for',
  personal: 'Looks personal',
  transfer: 'Looks like a transfer, card or loan payment',
  payout: 'Money from card sales',
  returned: 'A payment that came back',
  health: 'Looks like a medical cost',
  unclear: 'The bank text doesn’t say who was paid',
  mixed: 'You’ve booked this vendor two ways before',
  'home-office': 'Your home office share',
  'home-setup': 'Check your home office settings',
  'payout-recorded': 'You may have recorded this payment already',
  'left-out': 'You left this vendor out before',
};
const BY: Record<Suggestion['by'], string> = { you: 'From what you picked before', vendor: 'From the vendor’s name', ai: 'Picked by AI', none: '' };

type BankRow = Prisma.BankTransactionGetPayload<{
  select: {
    id: true;
    transactionDate: true;
    description: true;
    amount: true;
    transactionType: true;
    status: true;
    matchedJournalId: true;
    categoryAccountId: true;
    metadata: true;
    categoryAccount: { select: { id: true; name: true; accountType: true; accountNumber: true } };
    inboxReceipts: { select: { id: true; vendor: true } };
  };
}>;

const payeeLabel = (text: string | null): string => (text && (vendorName(text)?.text || cleanText(text))) || 'Payment';

@Injectable()
export class YearEndService {
  private readonly logger = new Logger(YearEndService.name);
  private readonly running = new Set<string>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly filings: Filings,
    private readonly bank: BankTransactionService,
    private readonly suggestions: BankAutoCategorizeService,
    private readonly receipts: ReceiptInboxService,
    private readonly reader: ReceiptReaderService,
    private readonly accounts: AccountService,
    private readonly vendors: VendorService,
    private readonly journals: JournalService,
  ) {}

  private chart(org: string) {
    return this.prisma.account.findMany({
      where: { organizationId: org },
      select: { id: true, accountNumber: true, name: true, accountType: true, accountSubtype: true, isActive: true, parentId: true },
      orderBy: { accountNumber: 'asc' },
    });
  }

  private bankRows(org: string, from: string, before: string): Promise<BankRow[]> {
    return this.prisma.bankTransaction.findMany({
      where: {
        bankAccount: { organizationId: org },
        status: { not: 'EXCLUDED' },
        transactionDate: { gte: new Date(`${from}T00:00:00Z`), lt: new Date(`${before}T00:00:00Z`) },
      },
      select: {
        id: true,
        transactionDate: true,
        description: true,
        amount: true,
        transactionType: true,
        status: true,
        matchedJournalId: true,
        categoryAccountId: true,
        metadata: true,
        categoryAccount: { select: { id: true, name: true, accountType: true, accountNumber: true } },
        inboxReceipts: { select: { id: true, vendor: true } },
      },
      orderBy: [{ transactionDate: 'asc' }, { id: 'asc' }],
    });
  }

  private async settings(org: string): Promise<Record<string, unknown>> {
    return fields((await this.prisma.organization.findUnique({ where: { id: org }, select: { settings: true } }))?.settings);
  }

  async setAutoPost(org: string, on: boolean) {
    const settings = await this.settings(org);
    await this.prisma.organization.update({ where: { id: org }, data: { settings: { ...settings, [AUTO_POST]: on } as Prisma.InputJsonObject } });
    return { autoPost: on };
  }

  private async answers(org: string, topics: string[]): Promise<Map<string, Map<string, unknown>>> {
    const rows = await this.prisma.efileAnswer.findMany({ where: { organizationId: org, topic: { in: topics } } });
    const out = new Map<string, Map<string, unknown>>(topics.map((t) => [t, new Map()]));
    for (const r of rows) out.get(r.topic)?.set(r.subject, r.value);
    return out;
  }

  private async settle(org: string, year: number, id: string, value: unknown, by: Person) {
    await this.save(org, `review:${year}`, id, { value, by: by.name, at: new Date().toISOString() }, by);
  }

  private async save(org: string, topic: string, subject: string, value: unknown, by: Person) {
    const data = { value: value as Prisma.InputJsonValue, setBy: by.userId };
    await this.prisma.efileAnswer.upsert({
      where: { organizationId_topic_subject: { organizationId: org, topic, subject } },
      create: { organizationId: org, topic, subject, ...data },
      update: data,
    });
  }

  private async gather(org: string, year: number) {
    const rules = rulesFor(year);
    const [chart, rows, answers, settings, company, statements, report, f1120, payees, filings, reads] = await Promise.all([
      this.chart(org),
      this.bankRows(org, `${year}-01-01`, `${year + 1}-01-01`),
      this.answers(org, [`review:${year}`, `944:${year}`, `940:${year}`, `NC-3:${year}`, `1120:${year}`, ...[1, 2, 3, 4].map((q) => `941:${year}-Q${q}`), 'review-run']),
      this.settings(org),
      this.prisma.organization.findUniqueOrThrow({ where: { id: org }, select: { name: true } }),
      this.filings.paychecks(org, year),
      this.filings.report1099(org, year),
      this.filings.form1120(org, year),
      this.filings.payees(org),
      this.filings.list(org, year),
      this.reader.reads(org),
    ]);
    const today = day(new Date());
    const later = today > `${year}-12-31` ? await this.bankRows(org, `${year + 1}-01-01`, `${year + 1}-12-31`) : [];
    const withReceipt = rows.filter((r) => r.matchedJournalId && r.inboxReceipts.length && !readSplit(r.metadata)).map((r) => r.matchedJournalId!);
    const sizes = withReceipt.length ? await this.prisma.journalLine.groupBy({ by: ['journalId'], where: { journalId: { in: withReceipt } }, _count: { _all: true } }) : [];
    const splitByHand = new Set(sizes.filter((s) => s._count._all > 2).map((s) => s.journalId));
    return { rules, chart, rows, splitByHand, later, answers, settings, company: company.name, statements, report, f1120, payees, filings, reads, settled: new Set(answers.get(`review:${year}`)?.keys()) };
  }

  private receiptPlan(g: Awaited<ReturnType<YearEndService['gather']>>, row: BankRow): { parts: ReceiptPart[]; problem: string | null; changes: boolean; before: number; after: number } | null {
    if (row.transactionType !== 'DEBIT' || row.inboxReceipts.length !== 1) return null;
    if (row.matchedJournalId && g.splitByHand.has(row.matchedJournalId)) return null;
    const office = readHomeOffice(g.settings);
    if (office && [row.description, row.inboxReceipts[0].vendor].some((name) => name && homeBillFor({ description: name, direction: 'DEBIT' }, office.bills))) return null;
    const stored = g.reads.get(row.inboxReceipts[0].id);
    if (!stored) return null;
    const split = readSplit(row.metadata);
    if (split?.homeOffice) return null;
    const paid = cents(row.amount);
    if (!stored.read) return { parts: [], problem: 'Books couldn’t read this receipt. Look at it yourself.', changes: true, before: 0, after: 0 };
    const settled = settleReceipt(stored.read, paid, g.chart, office?.ownerAccountId);
    if (split && settled.problem === null && settled.parts.every((p) => p.treatment === 'ask')) return null;
    const byId = new Map(g.chart.map((a) => [a.id, a]));
    const now = (split?.parts ?? (row.categoryAccountId ? [{ accountId: row.categoryAccountId, cents: paid }] : [])).map((p) => ({ cents: p.cents, treatment: treatmentOf(byId.get(p.accountId)) }));
    const before = writeOff(now);
    if (settled.problem !== null) return { parts: [], problem: settled.problem, changes: before > 0, before, after: 0 };
    const ask = settled.parts.some((p) => p.treatment === 'ask');
    return { parts: settled.parts, problem: null, changes: !row.matchedJournalId || ask || before !== settled.writeOffCents, before, after: settled.writeOffCents };
  }

  private receiptItem(g: Awaited<ReturnType<YearEndService['gather']>>, row: BankRow): ReviewItem | null {
    const plan = this.receiptPlan(g, row);
    const id = `receipt:${row.id}`;
    if (!plan?.changes || g.settled.has(id)) return null;
    const title = `${day(row.transactionDate)} ${row.inboxReceipts[0].vendor ?? row.description ?? 'Receipt'}`;
    const base = { id, kind: 'receipt' as const, title, cents: cents(row.amount), link: { label: 'Open the receipt', to: '/receipts' } };
    if (plan.problem) return sealed({ ...base, detail: plan.problem, suggestion: null });
    const byId = new Map(g.chart.map((a) => [a.id, a]));
    const counts = { full: 'Written off', half: 'Half written off', none: 'Not deductible', draw: 'Your draw', ask: 'You decide' };
    const parts = plan.parts.map((p) => ({
      label: (p.accountId && byId.get(p.accountId)?.name) || (p.treatment === 'none' ? NOT_DEDUCTIBLE.name : p.treatment === 'half' ? MEALS.name : 'Pick an account'),
      cents: p.cents,
      counts: p.use === 'gift' ? 'Up to $25 a person counts' : counts[p.treatment],
      accountId: p.accountId,
      items: p.items,
    }));
    const open = plan.parts.some((p) => !p.accountId && p.treatment !== 'none' && p.treatment !== 'half');
    return sealed({
      ...base,
      detail: row.matchedJournalId ? `Books writes off ${dollars(plan.before)} of this now. The items support ${dollars(plan.after)}.` : `The items support writing off ${dollars(plan.after)}.`,
      ruleKeys: ['general', 'personal', ...(plan.parts.some((p) => p.treatment === 'half') ? ['meals'] : [])],
      suggestion: open ? null : { label: plan.parts.length > 1 ? 'Split it this way' : `Book it as ${parts[0].label}`, value: plan.parts.map((p) => [p.accountId, p.treatment, p.cents]), sure: plan.parts.some((p) => p.treatment === 'ask') ? 'medium' : 'high', why: 'From the items on the receipt' },
      ask: { type: 'parts', parts },
    });
  }

  private spend(g: Awaited<ReturnType<YearEndService['gather']>>): SpendLine[] {
    return g.rows
      .filter((r) => r.transactionType === 'DEBIT' && r.matchedJournalId)
      .map((r) => ({ id: r.id, date: day(r.transactionDate), label: payeeLabel(r.description), cents: cents(r.amount), account: r.categoryAccount, receipt: r.inboxReceipts.length > 0 }));
  }

  private bankItems(g: Awaited<ReturnType<YearEndService['gather']>>, duplicates: Set<string>, handled: Set<string>): ReviewItem[] {
    const byId = new Map(g.chart.map((a) => [a.id, a]));
    return g.rows
      .filter((r) => r.status === 'UNMATCHED' && !r.matchedJournalId && !handled.has(r.id))
      .map((r) => {
        const s = fields(r.metadata).suggestion as Suggestion | undefined;
        const split = readSplit(r.metadata);
        const account = r.categoryAccount;
        const why = (s?.why && WHY[s.why]) || (s && BY[s.by]) || undefined;
        const duplicate = duplicates.has(r.id);
        return sealed({
          id: `bank:${r.id}`,
          kind: 'bank',
          title: `${day(r.transactionDate)} ${r.description ?? 'No description'}`,
          detail: `${r.transactionType === 'CREDIT' ? 'Money in' : 'Money out'}.${duplicate ? ' It may already be in the ledger.' : ''}${!account && why ? ` ${why}.` : ''}`,
          cents: cents(r.amount),
          suggestion:
            account && !duplicate
              ? {
                  label: split ? `Split: ${split.parts.map((p) => `${dollars(p.cents)} ${byId.get(p.accountId)?.name ?? ''}`.trim()).join(', ')}` : account.name,
                  value: { accountId: account.id, parts: split?.parts ?? null },
                  sure: s?.sure === 'high' ? 'high' : 'medium',
                  why,
                }
              : null,
          ...(!duplicate && { ask: { type: 'account' as const } }),
          ...(duplicate && { link: { label: 'Match it in bank review', to: '/banking/review' } }),
        });
      });
  }

  private wages(g: Awaited<ReturnType<YearEndService['gather']>>) {
    if (!g.statements.length) return null;
    const wages = new Set(g.chart.filter((a) => a.accountType === 'EXPENSE' && isWageAccount(a)).map((a) => a.id));
    return { accounts: wages, payable: this.payrollPayable(g.chart), main: g.chart.find((a) => wages.has(a.id)) };
  }

  private payrollPayable<T extends { name: string; accountType: string; isActive: boolean | null }>(chart: T[]): T | undefined {
    return chart.find((a) => a.accountType === 'LIABILITY' && a.isActive !== false && /payroll/i.test(a.name) && /tax|liabilit|withh/i.test(a.name));
  }

  private withheld(statements: ImportedPay[]): number {
    return statements.reduce(
      (t, p) => t + p.federalTax + p.socialSecurityTax + p.medicareTax + p.additionalMedicareTax + p.stateTax + (p.otherStates ?? []).reduce((s, o) => s + o.tax, 0) + p.retirement401k + (p.rothRetirement ?? 0),
      0,
    );
  }

  private async wageCheck(org: string, year: number, g: Awaited<ReturnType<YearEndService['gather']>>) {
    const w = this.wages(g);
    if (!w) return null;
    const during = { gte: new Date(`${year}-01-01T00:00:00Z`), lt: new Date(`${year + 1}-01-01T00:00:00Z`) };
    const sum = await this.prisma.journalLine.aggregate({
      where: { accountId: { in: [...w.accounts] }, journal: { organizationId: org, status: 'POSTED', journalDate: during, sourceType: { not: 'CLOSING' } } },
      _sum: { debit: true, credit: true },
    });
    const ledger = Math.round((Number(sum._sum.debit ?? 0) - Number(sum._sum.credit ?? 0)) * 100);
    return { ledger, gross: g.statements.reduce((t, p) => t + p.gross, 0), withheld: this.withheld(g.statements), canPost: !!w.payable && !!w.main };
  }

  private facts(year: number, g: Awaited<ReturnType<YearEndService['gather']>>, earlierPay: boolean): FormFacts {
    const of = (topic: string) => Object.fromEntries(g.answers.get(topic) ?? []);
    const told = g.answers.get(`944:${year}`)?.get('toldToFile');
    const federal = g.f1120.federal;
    const owners = ['L22a', 'L22b', 'L23', 'L24', 'L25', 'L26'].map((l) => federal.balanceSheet[l]?.closing.cents ?? 0).reduce((a, b) => a + b, 0) - (federal.balanceSheet.L27?.closing.cents ?? 0);
    const mapped = federal.balanceSheet.L28?.closing.cents !== null;
    return {
      year,
      hasPay: g.statements.length > 0,
      earlierPay,
      files944: typeof told === 'boolean' ? told : null,
      answers: { '941': of(`941:${year}-Q4`), '944': of(`944:${year}`), '940': of(`940:${year}`), 'NC-3': of(`NC-3:${year}`), '1120': of(`1120:${year}`) },
      taxPayments: findTaxPayments([...g.rows, ...g.later].filter((r) => r.transactionType === 'DEBIT').map((r) => ({ id: r.id, date: day(r.transactionDate), cents: cents(r.amount), label: r.description ?? '' }))),
      taxable: federal.lines['28'].cents,
      ncNetWorth: mapped ? owners : null,
      hasNcPay: g.statements.some((p) => p.state === 'NC' || p.otherStates?.some((o) => o.state === 'NC')),
    };
  }

  private async sections(org: string, year: number, g: Awaited<ReturnType<YearEndService['gather']>>): Promise<Section[]> {
    const byId = new Map(g.chart.map((a) => [a.id, a]));
    const receipts = g.rows.map((r) => this.receiptItem(g, r)).filter((i): i is ReviewItem => !!i);
    const handled = new Set(receipts.map((i) => i.id.slice('receipt:'.length)));
    const [duplicates, earlier, wages] = await Promise.all([
      this.bank.inLedger(org),
      this.prisma.journalLine.findFirst({
        where: { account: { organizationId: org, id: { in: [...(this.wages(g)?.accounts ?? [])] } }, journal: { status: 'POSTED', journalDate: { lt: new Date(`${year}-01-01T00:00:00Z`) } } },
        select: { id: true },
      }),
      this.wageCheck(org, year, g),
    ]);
    const spend = this.spend(g);
    const paidFrom = new Map(g.rows.map((r) => [r.id, (readSplit(r.metadata)?.parts.map((p) => byId.get(p.accountId)) ?? [r.categoryAccount]).filter((a) => a?.accountType === 'EXPENSE')]));
    const foreign = new Map(g.payees.map((p) => [p.vendorId, p.foreign]));
    const facts = this.facts(year, g, !!earlier);
    const draws = g.rows
      .filter((r) => r.matchedJournalId && r.transactionType === 'DEBIT')
      .flatMap((r) => readSplit(r.metadata)?.parts ?? [{ accountId: r.categoryAccountId ?? '', cents: cents(r.amount) }])
      .filter((p) => treatmentOf(byId.get(p.accountId)) === 'draw')
      .reduce((t, p) => t + p.cents, 0);
    const merchants = merchantItems(
      g.report.untied,
      (u) => [...new Map(u.payments.flatMap((p) => (paidFrom.get(p.id) ?? []).map((a) => [a!.id, a!] as const))).values()],
      g.rules,
      g.report.payees.map((p) => ({ name: p.name, cents: p.forms.reduce((t, f) => t + Object.values(f.boxes).reduce((s, b) => s + (b?.cents ?? 0), 0), 0) })),
    );
    const unmapped = g.f1120.federal.unmapped
      .filter((u) => byId.has(u.accountId))
      .map((u) => {
        const a = byId.get(u.accountId)!;
        const guess = guessReturnLine({ number: a.accountNumber, name: a.name, type: a.accountType, subtype: a.accountSubtype });
        return sealed({
          id: `account-line:${a.id}`,
          kind: 'account-line',
          title: `${a.accountNumber} ${a.name}`,
          cents: Math.abs(u.cents),
          detail: a.accountType,
          suggestion: guess && { label: guess.line, value: guess.line, sure: guess.sure, why: guess.why },
        });
      });
    const filer = await this.filings.filer(org);
    const workers = g.statements.length ? await this.filings.workers(org, year) : [];
    const setup: ReviewItem[] = [
      ...(!filer || !filer.ein
        ? [sealed({ id: 'setup:filer', kind: 'setup' as const, title: 'Your company’s name, address and EIN', detail: 'They go on every form. Only you should enter them.', suggestion: null, link: { label: 'Enter them', to: '/tax-filings' } })]
        : []),
      ...workers
        .filter((w) => !w.details || !w.ssn)
        .map((w) => sealed({ id: `setup:worker:${w.employeeId}`, kind: 'setup' as const, title: `${w.name}: Social Security number and address`, detail: 'The W-2 needs both. Only you should enter them.', suggestion: null, link: { label: 'Enter them', to: '/tax-filings' } })),
    ];
    return [
      { key: 'bank', title: 'Bank lines', note: 'Nothing posts until you accept it.', items: this.bankItems(g, duplicates, handled) },
      { key: 'receipts', title: 'Receipts with items to split', note: 'Books read each item. Only the ones that qualify are written off.', items: receipts },
      { key: 'contractors', title: 'Contractors and 1099s', note: '', items: [...merchants, ...payeeItems(g.report.payees, (id) => foreign.get(id) ?? null, g.company, year)] },
      { key: 'questions', title: 'Questions only you can answer', note: '', items: [...setup, ...questionItems(facts)] },
      { key: 'return-lines', title: 'Where each account goes on the corporate return', note: 'Accept once and Books uses it every year.', items: unmapped },
      { key: 'proof', title: 'Meals, travel, gifts and vehicle costs', note: 'The law allows these only with a business reason, and a receipt from $75 up.', items: proofItems(spend, g.settled) },
      { key: 'checks', title: 'Worth a second look', note: '', items: checkItems({ year, lines: spend, drawsCents: draws, wages }, g.settled) },
    ];
  }

  private forms(year: number, g: Awaited<ReturnType<YearEndService['gather']>>): { form: FormName; quarter: number; title: string; due: string }[] {
    const { due } = g.rules;
    const told = g.answers.get(`944:${year}`)?.get('toldToFile');
    const gets = (form: string) => g.report.payees.some((p) => p.result !== 'no-form' && p.forms.some((f) => f.form === form));
    const quarters = [1, 2, 3, 4].filter((q) => g.statements.some((p) => Math.ceil(Number(p.payDate.slice(5, 7)) / 3) === q));
    const nc = g.statements.some((p) => p.state === 'NC' || p.otherStates?.some((o) => o.state === 'NC'));
    return [
      ...(gets('1099-NEC') ? [{ form: '1099-NEC' as const, quarter: 0, title: '1099-NEC for contractors', due: due.form1099Nec }] : []),
      ...(gets('1099-MISC') ? [{ form: '1099-MISC' as const, quarter: 0, title: '1099-MISC', due: due.form1099MiscElectronic }] : []),
      ...(g.statements.length ? [{ form: 'W-2' as const, quarter: 0, title: 'W-2s for employees', due: due.w2 }] : []),
      ...(g.statements.length && told !== false ? [{ form: '944' as const, quarter: 0, title: 'Form 944, payroll tax for the year', due: due.form944 }] : []),
      ...(told === false ? quarters.map((q) => ({ form: '941' as const, quarter: q, title: `Form 941, payroll tax for quarter ${q}`, due: due.form941[q - 1] })) : []),
      ...(g.statements.length ? [{ form: '940' as const, quarter: 0, title: 'Form 940, federal unemployment tax', due: due.form940 }] : []),
      ...(nc ? [{ form: 'NC-3' as const, quarter: 0, title: 'NC-3, North Carolina withholding', due: due.ncW2 }] : []),
      { form: '1120', quarter: 0, title: 'Form 1120, corporate income tax', due: due.form1120 },
    ];
  }

  private async returns(org: string, year: number, g: Awaited<ReturnType<YearEndService['gather']>>): Promise<(ReturnRow & { contentHash?: string })[]> {
    const rows = await Promise.all(
      this.forms(year, g).map(async (f): Promise<ReturnRow & { contentHash?: string }> => {
        const now = await this.filings.check(org, f.form, year, f.quarter);
        const latest = g.filings.find((x) => x.form === f.form && x.quarter === f.quarter && x.system === 'production');
        const done = latest && ['approved', 'sent', 'accepted'].includes(latest.state);
        const figures = (f.form === '1120' ? (now.figures as { federal: { lines: Record<string, Figure> } }).federal : now.figures) as { lines?: Record<string, Figure> };
        const owed = { '944': '11', '941': '14', '940': '14', '1120': '35' }[f.form as string];
        const states = f.form === 'W-2' ? [...new Set((now.figures as W2[]).flatMap((w) => w.states.map((x) => x.state)))].filter((x) => x !== 'NC') : [];
        return {
          ...f,
          state: done || (latest?.state === 'rejected' && latest.contentHash === now.contentHash) ? latest.state : now.gaps.length ? 'waiting' : 'ready',
          gaps: done ? [] : now.gaps,
          owedCents: owed ? (figures?.lines?.[owed]?.cents ?? null) : null,
          official: (OFFICIAL_FORMS as readonly string[]).includes(f.form),
          contentHash: now.contentHash,
          ...(states.length && { note: `${states.join(' and ')} ${states.length === 1 ? 'needs its' : 'need their'} own W-2 filing, which Books doesn’t prepare.` }),
          ...(f.form === '1120' && { note: `The IRS form for ${year} isn’t in Books yet, so these are the figures for your accountant or filing software.` }),
        };
      }),
    );
    const nc = g.f1120.northCarolina;
    rows.push({ form: 'CD-405', quarter: 0, title: 'CD-405, North Carolina corporate tax', due: nc.dueDate, state: nc.total.cents === null ? 'waiting' : 'ready', gaps: nc.total.missing, owedCents: nc.total.cents, official: false, note: 'An estimate for your accountant. Books doesn’t file this one.' });
    return rows;
  }

  async review(org: string, year: number) {
    const g = await this.gather(org, year);
    const [sections, returns, waiting] = await Promise.all([this.sections(org, year, g), this.returns(org, year, g), this.reader.on(org) ? this.reader.waiting(org) : Promise.resolve([])]);
    const posted = g.rows.filter((r) => r.matchedJournalId).length;
    return {
      year,
      last: (g.answers.get('review-run')?.get('last') as LastRun | undefined) ?? null,
      autoPost: g.settings[AUTO_POST] === true,
      reading: { on: this.reader.on(org), waiting: waiting.length, read: [...g.reads.values()].filter((r) => r.read).length, failed: [...g.reads.values()].filter((r) => !r.read).length },
      done: { lines: posted, of: g.rows.length, paychecks: g.statements.length, receipts: g.rows.filter((r) => r.inboxReceipts.length).length },
      sections: sections.filter((s) => s.items.length),
      returns: returns.map(({ contentHash: _hash, ...r }) => r),
    };
  }

  async accept(org: string, year: number, wanted: Accepted[], by: Person & { email: string }) {
    const g = await this.gather(org, year);
    const items = new Map((await this.sections(org, year, g)).flatMap((s) => s.items).map((i) => [i.id, i]));
    const skipped: { id: string; reason: string }[] = [];
    const touched: string[] = [];
    let accepted = 0;
    for (const w of wanted) {
      const item = items.get(w.id);
      try {
        if (!item) throw new BadRequestException('It isn’t waiting any more');
        if (w.value === undefined) {
          if (!item.suggestion) throw new BadRequestException('Books has no suggestion for this, so pick one');
          if (w.seal !== item.seal) throw new ConflictException('The suggestion changed since you opened this. Look at it again');
        }
        await this.apply(org, year, item, w.value === undefined ? item.suggestion!.value : w.value, w.value === undefined, g, by);
        accepted++;
        if (item.kind === 'bank' || item.kind === 'receipt') touched.push(w.id.slice(w.id.indexOf(':') + 1));
      } catch (e) {
        skipped.push({ id: w.id, reason: reason(e) });
      }
    }
    if (touched.length) await this.suggestions.relearn(org, await this.bank.vendorKeys(org, touched)).catch((e) => this.logger.warn(reason(e)));
    return { accepted, skipped };
  }

  private async apply(org: string, year: number, item: ReviewItem, value: unknown, suggested: boolean, g: Awaited<ReturnType<YearEndService['gather']>>, by: Person & { email: string }) {
    const subject = item.id.slice(item.id.indexOf(':') + 1);
    switch (item.kind) {
      case 'bank': {
        const accountId = String(fields(value).accountId ?? '');
        if (!g.chart.some((a) => a.id === accountId)) throw new BadRequestException('Pick an account');
        return this.confirm(org, { id: subject, accountId, ...(!suggested && { whole: true }) });
      }
      case 'receipt': {
        const given = fields(value);
        if (!suggested && given.keep === true) return this.settle(org, year, item.id, 'kept', by);
        const row = g.rows.find((r) => r.id === subject)!;
        const plan = this.receiptPlan(g, row);
        if (!plan || plan.problem) throw new BadRequestException(plan?.problem ?? 'Books has not read this receipt yet');
        const picks = suggested ? {} : (Object.fromEntries(Object.entries(fields(given.picks)).filter(([, v]) => g.chart.some((a) => a.id === v))) as Record<string, string>);
        const lacks = (treatment: string) => plan.parts.some((p, i) => p.treatment === treatment && !p.accountId && !picks[i]);
        const parts = splitParts(plan.parts, picks, { ...(lacks('none') && { none: await this.notDeductible(org) }), ...(lacks('half') && { half: await this.meals(org) }) });
        if (!parts) throw new BadRequestException('Pick an account for each part');
        await this.rebook(org, row, parts);
        return this.settle(org, year, item.id, parts.map((p) => ({ accountId: p.accountId, cents: p.cents })), by);
      }
      case 'merchant': {
        const names = [subject, ...(item.also ?? [])];
        let vendorId: string | null = null;
        if (value !== 'none') {
          if (value !== 'contractor' && value !== 'abroad') throw new BadRequestException('Pick one of the choices');
          const existing = g.payees.find((p) => samePerson(p.name, subject) || p.name.toLowerCase() === subject.toLowerCase());
          vendorId = existing?.vendorId ?? (await this.vendors.create(org, { name: subject, is1099: value === 'contractor' })).id;
          if (!existing) await this.filings.savePayee(org, vendorId, { kind: 'unknown', foreign: value === 'abroad', ...(value === 'abroad' && { workedInUs: null }), usualFor: 'services' }, by);
        }
        for (const name of names) await this.filings.tieMerchant(org, name, vendorId, by);
        return;
      }
      case 'account-line':
        return this.filings.mapAccount(org, subject, typeof value === 'string' ? value : null, by);
      case 'answer': {
        const [form, key] = subject.split(':') as [FormFactsForm, string];
        const clean = form === '944' && key === 'toldToFile' && typeof value === 'string' ? value === 'yes' : value;
        for (const q of form === '941' ? [1, 2, 3, 4] : [0]) await this.filings.saveAnswer(org, form, year, q, key, clean, by);
        return;
      }
      case 'proof': {
        const given = fields(value);
        const lines = item.also ?? [subject];
        if (given.drop === true) {
          const none = await this.notDeductible(org);
          for (const id of lines) {
            const row = g.rows.find((r) => r.id === id)!;
            await this.rebook(org, row, [{ accountId: none, cents: cents(row.amount), note: 'no proof of the business reason' }]);
            await this.settle(org, year, `proof:${id}`, 'dropped', by);
          }
          return;
        }
        const text = typeof given.text === 'string' ? given.text.trim().slice(0, 500) : '';
        if (text.length < 5) throw new BadRequestException('Write where you were, who with, and the business reason');
        const personal = new Set(Array.isArray(given.personal) ? given.personal.filter((id) => lines.includes(id as string)) : []);
        const draw = personal.size ? drawAccount(g.chart, readHomeOffice(g.settings)?.ownerAccountId) : undefined;
        if (personal.size && !draw) throw new BadRequestException('Add an owner’s draws account first');
        for (const id of lines) {
          if (personal.has(id)) await this.rebook(org, g.rows.find((r) => r.id === id)!, [{ accountId: draw!.id, cents: cents(g.rows.find((r) => r.id === id)!.amount), note: 'personal' }]);
          else await this.settle(org, year, `proof:${id}`, { text }, by);
        }
        return;
      }
      case 'check':
        if (item.id === 'check:meals') {
          const meals = await this.meals(org);
          for (const id of item.suggestion!.value as string[]) {
            const row = g.rows.find((r) => r.id === id)!;
            if (!readSplit(row.metadata)) await this.rebook(org, row, [{ accountId: meals, cents: cents(row.amount) }]);
          }
          return;
        }
        if (item.id === 'check:wages') {
          if (!suggested) throw new BadRequestException('Open payroll to fix this');
          return this.addWithheld(org, year, g, item, by);
        }
        if (item.ask?.type !== 'choice' || !item.ask.options.some((o) => o.value === value)) throw new BadRequestException('Pick one of the choices');
        return this.settle(org, year, item.id, value, by);
      default:
        throw new BadRequestException('Open the page for this one');
    }
  }

  private async confirm(org: string, choice: { id: string; accountId: string; parts?: { accountId: string; amount: number; note?: string }[]; whole?: boolean }) {
    const { skipped } = await this.bank.confirm(org, [choice]);
    if (skipped.length) throw new BadRequestException(skipped[0].reason);
  }

  private async rebook(org: string, seen: BankRow, parts: SplitPart[]) {
    const now = await this.prisma.bankTransaction.findUniqueOrThrow({ where: { id: seen.id }, select: { metadata: true, matchedJournalId: true, categoryAccountId: true } });
    if (now.categoryAccountId !== seen.categoryAccountId || now.matchedJournalId !== seen.matchedJournalId || JSON.stringify(now.metadata) !== JSON.stringify(seen.metadata)) throw new ConflictException('This payment just changed. Look at it again');
    const row = { ...seen, ...now };
    const to = (list: SplitPart[]) =>
      list.length > 1
        ? { id: row.id, accountId: list[0].accountId, parts: list.map((p) => ({ accountId: p.accountId, amount: p.cents / 100, ...(p.note && { note: p.note }) })) }
        : { id: row.id, accountId: list[0].accountId, whole: true };
    if (!row.matchedJournalId) return this.confirm(org, to(parts));
    const { skipped } = await this.bank.undo(org, [row.id]);
    if (skipped.length) throw new BadRequestException(skipped[0].reason);
    try {
      await this.confirm(org, to(parts));
    } catch (e) {
      const before = readSplit(row.metadata)?.parts ?? [{ accountId: row.categoryAccountId!, cents: cents(row.amount) }];
      await this.confirm(org, to(before)).catch((x) => this.logger.error(`Bank line ${row.id} is back in review: ${reason(x)}`));
      throw e;
    }
  }

  private notDeductible(org: string): Promise<string> {
    return this.ensure(org, notDeductibleAccount, NOT_DEDUCTIBLE, AccountSubType.OTHER_EXPENSE);
  }

  private meals(org: string): Promise<string> {
    return this.ensure(org, mealsAccount, MEALS, AccountSubType.OPERATING_EXPENSE);
  }

  private async ensure(org: string, find: (chart: ChartAccount[]) => ChartAccount | undefined, wanted: { number: string; name: string; description: string }, subType: AccountSubType): Promise<string> {
    const chart = await this.chart(org);
    const found = find(chart);
    if (found) return found.id;
    const used = new Set(chart.map((a) => a.accountNumber));
    let number = Number(wanted.number);
    while (used.has(String(number))) number++;
    const made = await this.accounts.create(org, { code: String(number), name: wanted.name, type: AccountType.EXPENSE, subType, normalBalance: NormalBalance.DEBIT, description: wanted.description });
    return made.id;
  }

  private async addWithheld(org: string, year: number, g: Awaited<ReturnType<YearEndService['gather']>>, item: ReviewItem, by: Person) {
    const w = this.wages(g);
    const amount = (item.cents ?? 0) / 100;
    if (!w?.main || !w.payable || !amount) throw new BadRequestException('Books needs a wages account and a payroll tax account first');
    const description = `Tax held back from ${year} pay`;
    const entry = await this.journals.create(
      org,
      {
        date: `${year}-12-31`,
        type: JournalType.GENERAL,
        source: JournalSource.PAYROLL,
        reference: `WITHHELD-${year}`,
        description,
        lines: [
          { accountId: w.main.id, debit: amount, description },
          { accountId: w.payable.id, credit: amount, description },
        ],
      },
      by.userId,
    );
    try {
      await this.journals.post(org, entry.id);
    } catch (e) {
      await this.journals.delete(org, entry.id);
      throw e;
    }
  }

  async run(org: string, year: number): Promise<LastRun> {
    if (this.running.has(org)) throw new ConflictException('Books is already working on this');
    this.running.add(org);
    try {
      await this.suggestions.run(org, true);
      const attached = await this.attachSure(org);
      const posted = (await this.settings(org))[AUTO_POST] === true ? await this.postSure(org, year) : [];
      const g = await this.gather(org, year);
      const prepared: string[] = [];
      for (const r of await this.returns(org, year, g)) {
        if (r.form === 'CD-405' || r.state !== 'ready') continue;
        const latest = g.filings.find((f) => f.form === r.form && f.quarter === r.quarter && f.system === 'production');
        if (latest && latest.contentHash === r.contentHash && latest.state === 'ready') continue;
        await this.filings.prepareFiling(org, r.form, year, r.quarter, 'production', BOOKS);
        prepared.push(r.title);
      }
      const last: LastRun = { at: new Date().toISOString(), posted, attached, prepared };
      await this.save(org, 'review-run', 'last', last, BOOKS);
      return last;
    } finally {
      this.running.delete(org);
    }
  }

  private async attachSure(org: string): Promise<number> {
    const admin = await this.prisma.user.findFirst({ where: { organizationId: org, role: 'ADMIN' }, select: { id: true, email: true, role: true }, orderBy: { createdAt: 'asc' } });
    if (!admin) return 0;
    const { items } = await this.receipts.list(org, 'NEW');
    const sure = items.filter((r) => r.owner !== 'PERSONAL' && r.suggestion?.sure === 'high').map((r) => ({ receiptId: r.id, bankTransactionId: r.suggestion!.bankTransactionId }));
    if (!sure.length) return 0;
    return (await this.receipts.attach(org, sure, admin as ExpenseUser)).attached;
  }

  private async postSure(org: string, year: number): Promise<LastRun['posted']> {
    const g = await this.gather(org, year);
    const posted: LastRun['posted'] = [];
    for (const row of g.rows) {
      const s = fields(row.metadata).suggestion as Suggestion | undefined;
      if (row.status !== 'UNMATCHED' || row.matchedJournalId || !row.categoryAccount || s?.sure !== 'high' || this.receiptPlan(g, row)?.changes) continue;
      const { added } = await this.bank.confirm(org, [{ id: row.id, accountId: row.categoryAccount.id }]);
      if (added) posted.push({ id: row.id, label: `${day(row.transactionDate)} ${row.description ?? ''}`.trim(), account: row.categoryAccount.name, cents: cents(row.amount) });
    }
    return posted;
  }

  @Cron('20 4 * * *')
  async nightly() {
    const org = process.env.BOOKS_BANK_AI_COMPANY;
    if (!org) return;
    const year = new Date().getUTCMonth() < 10 ? new Date().getUTCFullYear() - 1 : new Date().getUTCFullYear();
    try {
      rulesFor(year);
      await this.run(org, year);
    } catch (e) {
      this.logger.warn(`Nightly review did not finish: ${reason(e)}`);
    }
  }
}

type FormFactsForm = '941' | '944' | '940' | 'NC-3' | '1120';
