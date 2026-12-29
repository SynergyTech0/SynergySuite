import { BadRequestException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import {
  AI_BATCH,
  aiCompany,
  aiKeyConfig,
  aiPrompt,
  aiSchema,
  aiSource,
  AI_SYSTEM,
  askWithKey,
  questionFor,
  readAnswers,
  type AiAccount,
  type AiAnswer,
  type AiQuestion,
} from './bank-ai';
import { CATEGORIES, accountFor, isSureCategory, refundedCategory, suggestCategory } from './bank-categories';
import { payoutSplits, payoutsAreIncome, type PayoutSplit } from './stripe-payouts';
import { PICKS_KEPT, groupAfter, groupLines, type Pick } from './bank-groups';
import { billName, homeBillFor, homeParts, readHomeOffice, readSplit, sameSplit, withSplit, type HomeOffice, type LineSplit } from './bank-split';
import { sameVendor, vendorName } from './vendor-name';
import { holdReason, isPayout, processorOf, vendorKey, type Direction, type HoldReason } from './bank-text';

export type Suggestion = {
  by: 'you' | 'vendor' | 'ai' | 'none';
  sure: 'high' | 'medium' | 'low';
  why?: HoldReason | 'left-out' | 'mixed' | 'payout-recorded' | 'home-office' | 'home-setup';
  asked?: boolean;
};

type Account = { id: string; accountNumber: string; name: string; accountType: string; isActive?: boolean | null; parentId?: string | null };
type Line = {
  id: string;
  description: string;
  direction: Direction;
  date: Date;
  cents: number;
  key: string | null;
  storedKey: string | null;
  accountId: string | null;
  accountName: string | null;
  metadata: Record<string, unknown>;
};
type Verdict = { account?: Account; suggestion: Suggestion; payout?: PayoutSplit; split?: LineSplit; vendor?: string };
type History = { after: number; past: Map<string, (string | null)[]>; picks: Pick[] };

const DONE: Prisma.BankTransactionWhereInput = { status: { in: ['CLEARED', 'MATCHED', 'RECONCILED', 'EXCLUDED'] } };
const PAYOUT_WINDOW = 14 * 86_400_000;

const coveredBy = (line: Line, recorded: Date[]) =>
  recorded.some((d) => d.getTime() <= line.date.getTime() + 86_400_000 && line.date.getTime() - d.getTime() <= PAYOUT_WINDOW);

const historyKey = (line: { description: string; direction: Direction; key?: string | null }) => {
  const name = processorOf(line.description) ?? line.key ?? vendorKey(line.description);
  return name ? `${line.direction}|${name}` : null;
};

const textOf = (metadata: unknown, field: string) => {
  const value = metadata && typeof metadata === 'object' ? (metadata as Record<string, unknown>)[field] : undefined;
  return typeof value === 'string' ? value : null;
};

const groupLine = (l: Line, recorded: Date[], inLedger = false) => ({
  id: l.id,
  description: l.description,
  direction: l.direction,
  accountId: l.accountId,
  hint: textOf(l.metadata, 'vendor'),
  why: (l.metadata.suggestion as Suggestion | undefined)?.why,
  inLedger,
  recorded: coveredBy(l, recorded),
});

const ownerAccounts = (chart: { id: string; accountType: string }[]) => new Set(chart.filter((a) => a.accountType === 'EQUITY').map((a) => a.id));

const sameSuggestion = (a: Suggestion | undefined, b: Suggestion) =>
  !!a && a.by === b.by && a.sure === b.sure && a.why === b.why && !!a.asked === !!b.asked;

@Injectable()
export class BankAutoCategorizeService {
  private readonly logger = new Logger(BankAutoCategorizeService.name);
  private readonly asking = new Set<string>();

  constructor(private readonly prisma: PrismaService) {}

  async run(organizationId: string, useAi = false) {
    const chart = await this.chart(organizationId);
    const waiting = await this.reviewLines(organizationId);
    const homes = await this.homeBills(organizationId, waiting, chart);
    const lines = waiting.filter(
      (l) => homes.has(l.id) || l.metadata.split || !l.accountId || !l.metadata.suggestion || isPayout(l.description, l.direction),
    );
    const history = await this.history(organizationId);
    const verdicts = new Map<string, Verdict>();
    const recorded = await this.recordedPayments(organizationId, lines);
    const similar = this.similar(lines, chart, history, recorded);
    for (const line of lines) verdicts.set(line.id, homes.get(line.id) ?? similar.get(line.id) ?? this.settle(line, chart, history, recorded));
    const unsplit = lines.filter((l) => verdicts.get(l.id)?.account && verdicts.get(l.id)?.suggestion.why === 'payout' && !l.metadata.payout);
    for (const [id, split] of await payoutSplits(unsplit)) verdicts.get(id)!.payout = split;
    await this.save(lines, verdicts);

    const categorized = [...verdicts.values()].filter((v) => v.account).length;
    let aiCategorized = 0;
    let aiUsed = false;
    if (useAi && aiSource() === 'key' && aiCompany(organizationId)) {
      const result = await this.askNow(organizationId);
      aiCategorized = result.categorized;
      aiUsed = result.used;
    }
    const unanswered = aiSource() !== 'off' && aiCompany(organizationId) ? (await this.openQuestions(organizationId)).lines : 0;
    return {
      total: lines.length,
      categorized,
      aiCategorized,
      remaining: lines.length - categorized - aiCategorized,
      waitingForAi: unanswered,
      aiUsed,
    };
  }

  async runQuietly(organizationId: string) {
    try {
      return await this.run(organizationId, true);
    } catch (e) {
      this.logger.warn(`Suggestions did not run: ${(e as Error).message}`);
      return null;
    }
  }

  async relearn(organizationId: string, keys: (string | null)[]) {
    const wanted = new Set(keys.filter((k): k is string => !!k));
    if (!wanted.size) return 0;
    const processors = new Set([...wanted].map(processorOf).filter((p): p is string => !!p));
    const waiting = await this.reviewLines(organizationId);
    if (!waiting.length) return 0;
    const lines = waiting.filter((l) => (l.key && wanted.has(l.key)) || processors.has(processorOf(l.description) ?? ''));
    const chart = await this.chart(organizationId);
    const history = await this.history(organizationId);
    const recorded = await this.recordedPayments(organizationId, waiting);
    const homes = await this.homeBills(organizationId, waiting, chart);
    const verdicts = this.similar(waiting.filter((l) => !homes.has(l.id)), chart, history, recorded);
    for (const line of lines) {
      if (verdicts.has(line.id) || homes.has(line.id)) continue;
      const payout = isPayout(line.description, line.direction);
      if (payout && coveredBy(line, recorded)) continue;
      const learned = this.fromHistory(line, chart, history);
      if (payout && !payoutsAreIncome() && learned?.suggestion.sure !== 'high') continue;
      if (learned) verdicts.set(line.id, learned);
    }
    await this.save(waiting, verdicts);
    return verdicts.size;
  }

  async job(organizationId: string) {
    if (aiSource() !== 'worker' || !aiCompany(organizationId)) return null;
    const { accounts, questions } = await this.openQuestions(organizationId);
    if (!questions.length) return null;
    const batch = questions.slice(0, AI_BATCH);
    return { system: AI_SYSTEM, prompt: aiPrompt(accounts, batch), schema: aiSchema(accounts), lines: batch.length };
  }

  async answer(organizationId: string, value: unknown) {
    if (aiSource() !== 'worker' || !aiCompany(organizationId)) throw new BadRequestException('AI suggestions are off');
    const { accounts, questions } = await this.openQuestions(organizationId);
    return { applied: await this.apply(organizationId, readAnswers(value, accounts, questions)) };
  }

  private async askNow(organizationId: string): Promise<{ used: boolean; categorized: number }> {
    if (this.asking.has(organizationId)) return { used: false, categorized: 0 };
    this.asking.add(organizationId);
    let categorized = 0;
    let used = false;
    try {
      const config = aiKeyConfig();
      if (!config) return { used, categorized };
      const { accounts, questions } = await this.openQuestions(organizationId);
      for (let i = 0; i < questions.length; i += AI_BATCH) {
        const batch = questions.slice(i, i + AI_BATCH);
        const answers = await askWithKey(accounts, batch, config);
        used = true;
        categorized += await this.apply(organizationId, answers);
      }
    } catch (e) {
      this.logger.warn(`AI suggestions stopped, the rest wait for review: ${(e as Error).message}`);
    } finally {
      this.asking.delete(organizationId);
    }
    return { used, categorized };
  }

  private async openQuestions(organizationId: string) {
    const chart = await this.chart(organizationId);
    const parents = new Set(chart.map((a) => a.parentId));
    const accounts: AiAccount[] = chart
      .filter((a) => (a.accountType === 'EXPENSE' || a.accountType === 'REVENUE') && (!parents.has(a.id) || /^other\b/i.test(a.name)))
      .map((a) => ({ number: a.accountNumber, name: a.name, type: a.accountType }));
    const questions = new Map<string, AiQuestion>();
    let count = 0;
    for (const line of await this.reviewLines(organizationId)) {
      const s = line.metadata.suggestion as Suggestion | undefined;
      if (line.accountId || !s || s.by !== 'none' || s.why || s.asked) continue;
      const q = questionFor(line.description, line.direction);
      if (!q) continue;
      questions.set(q.ref, q);
      count++;
    }
    return { accounts, questions: [...questions.values()], lines: count };
  }

  private async apply(organizationId: string, answers: AiAnswer[]): Promise<number> {
    if (!answers.length) return 0;
    const byRef = new Map(answers.map((a) => [a.ref, a]));
    const chart = new Map((await this.chart(organizationId)).map((a) => [a.accountNumber, a]));
    const lines = (await this.reviewLines(organizationId)).filter((l) => !l.accountId);
    const verdicts = new Map<string, Verdict>();
    let categorized = 0;
    for (const line of lines) {
      const s = line.metadata.suggestion as Suggestion | undefined;
      if (!s || s.by !== 'none' || s.why || s.asked) continue;
      const answer = byRef.get(questionFor(line.description, line.direction)?.ref ?? '');
      if (!answer) continue;
      const account = answer.kind === 'business' ? chart.get(answer.account) : undefined;
      const why = answer.kind === 'business' ? (account ? undefined : 'unclear') : answer.kind;
      if (account) categorized++;
      verdicts.set(line.id, {
        account,
        suggestion: { by: 'ai', sure: account ? answer.sure : 'low', asked: true, ...(why && { why }) },
        vendor: answer.vendor,
      });
    }
    await this.save(lines, verdicts);
    return categorized;
  }

  private settle(line: Line, chart: Account[], history: History, recorded: Date[]): Verdict {
    const payout = isPayout(line.description, line.direction);
    if (payout && coveredBy(line, recorded)) return { suggestion: { by: 'none', sure: 'low', why: 'payout-recorded' } };
    const learned = this.fromHistory(line, chart, history);
    if (payout && !payoutsAreIncome() && learned?.suggestion.sure !== 'high') return { suggestion: { by: 'none', sure: 'low', why: 'payout' } };
    if (learned) return learned;
    if (payout) {
      const income = accountFor(CATEGORIES.find((c) => c.key === 'service-revenue')!, chart);
      return income
        ? { account: income, suggestion: { by: 'vendor', sure: 'medium', why: 'payout' } }
        : { suggestion: { by: 'none', sure: 'low', why: 'payout' } };
    }
    const why = holdReason(line.description, line.direction);
    if (why) return { suggestion: { by: 'none', sure: 'low', why } };
    const refundOf = line.direction === 'CREDIT' ? refundedCategory(line.description) : undefined;
    const key = refundOf ? undefined : suggestCategory(line.description, line.direction);
    const category = CATEGORIES.find((c) => c.key === (refundOf ?? key));
    const account = category && accountFor(category, chart);
    if (category && account) {
      return { account, suggestion: { by: 'vendor', sure: key && isSureCategory(category.key) ? 'high' : 'medium' } };
    }
    const before = line.metadata.suggestion as Suggestion | undefined;
    if (before?.asked) return { suggestion: before };
    return { suggestion: { by: 'none', sure: 'low' } };
  }

  private async homeBills(organizationId: string, lines: Line[], chart: Account[], settings?: Record<string, unknown>): Promise<Map<string, Verdict>> {
    const verdicts = new Map<string, Verdict>();
    const office = readHomeOffice(settings ?? (await this.settings(organizationId)));
    if (!office) return verdicts;
    const byId = new Map(chart.map((a) => [a.id, a]));
    for (const line of lines) {
      const bill = homeBillFor(line, office.bills);
      if (!bill) continue;
      if (!byId.has(bill.accountId) || !byId.has(office.ownerAccountId)) {
        verdicts.set(line.id, { suggestion: { by: 'none', sure: 'low', why: 'home-setup' } });
        continue;
      }
      const parts = homeParts(line.cents, bill.accountId, office);
      verdicts.set(line.id, {
        account: byId.get(parts[0].accountId),
        suggestion: { by: 'you', sure: 'high', why: 'home-office' },
        ...(parts.length > 1 && { split: { parts, homeOffice: { officeSqFt: office.officeSqFt, homeSqFt: office.homeSqFt } } }),
      });
    }
    return verdicts;
  }

  async homeOffice(organizationId: string) {
    const office = readHomeOffice(await this.settings(organizationId));
    if (!office) return { office: null };
    const rows = office.bills.length
      ? await this.prisma.bankTransaction.findMany({
          where: { bankAccount: { organizationId } },
          select: { description: true, transactionType: true },
          orderBy: { transactionDate: 'desc' },
          take: 5000,
        })
      : [];
    const seen = new Map<string, number>();
    for (const r of rows) {
      const bill = homeBillFor({ description: r.description ?? '', direction: r.transactionType === 'CREDIT' ? 'CREDIT' : 'DEBIT' }, office.bills);
      if (bill) seen.set(bill.name, (seen.get(bill.name) ?? 0) + 1);
    }
    return { office: { ...office, bills: office.bills.map((b) => ({ ...b, seen: seen.get(b.name) ?? 0 })) } };
  }

  async setHomeOffice(organizationId: string, dto: HomeOffice | null) {
    let office: HomeOffice | null = null;
    if (dto) {
      if (dto.homeSqFt <= dto.officeSqFt) throw new BadRequestException('The home has to be bigger than the office');
      const chart = new Map((await this.chart(organizationId)).map((a) => [a.id, a]));
      const owner = chart.get(dto.ownerAccountId);
      if (!owner || owner.accountType === 'EXPENSE' || owner.accountType === 'REVENUE') throw new BadRequestException("Pick an equity or loan account for the owner's share");
      const bills: HomeOffice['bills'] = [];
      for (const { name: typed, accountId } of dto.bills) {
        const name = typed.trim();
        const vendor = vendorName(name);
        if (!vendor || vendor.person) throw new BadRequestException(`Type "${name}" the way the bank shows the company's name`);
        if (chart.get(accountId)?.accountType !== 'EXPENSE') throw new BadRequestException(`Pick an expense account for ${name}`);
        if (bills.some((b) => sameVendor(vendorName(b.name)!, vendor))) throw new BadRequestException(`${name} is listed twice`);
        bills.push({ name, accountId });
      }
      office = { officeSqFt: dto.officeSqFt, homeSqFt: dto.homeSqFt, ownerAccountId: dto.ownerAccountId, bills };
    }
    const { homeOffice: _old, ...settings } = await this.settings(organizationId);
    await this.prisma.organization.update({
      where: { id: organizationId },
      data: { settings: { ...settings, ...(office && { homeOffice: office }) } as Prisma.InputJsonObject },
    });
    await this.run(organizationId);
    return this.homeOffice(organizationId);
  }

  async addHomeBill(organizationId: string, lineId: string, accountId: string) {
    const office = readHomeOffice(await this.settings(organizationId));
    if (!office) throw new BadRequestException('Set the home office share first');
    const line = await this.prisma.bankTransaction.findFirst({ where: { id: lineId, bankAccount: { organizationId } }, select: { description: true } });
    if (!line) throw new NotFoundException('Bank line not found');
    const name = billName(line.description ?? '');
    if (!name) throw new BadRequestException('This line does not name a company, so its bills cannot be recognized');
    const listed = homeBillFor({ description: line.description ?? '', direction: 'DEBIT' }, office.bills);
    const bills = listed ? office.bills.map((b) => (b === listed ? { ...b, accountId } : b)) : [...office.bills, { name, accountId }];
    return this.setHomeOffice(organizationId, { ...office, bills });
  }

  private similar(lines: Line[], chart: Account[], history: History, recorded: Date[]): Map<string, Verdict> {
    const { groups } = groupLines(history.picks, lines.map((l) => groupLine(l, recorded)), history.after, ownerAccounts(chart));
    const verdicts = new Map<string, Verdict>();
    for (const group of groups) {
      const account = chart.find((a) => a.id === group.accountId);
      if (account) for (const id of group.lines) verdicts.set(id, { account, suggestion: { by: 'you', sure: 'high' } });
    }
    return verdicts;
  }

  private fromHistory(line: Line, chart: Account[], history: History): Verdict | null {
    const past = history.past.get(historyKey(line) ?? '');
    if (!past?.length) return null;
    if (past[0] === null) return { suggestion: { by: 'you', sure: 'low', why: 'left-out' } };
    const account = chart.find((a) => a.id === past[0]);
    if (!account) return null;
    const mixed = past.some((id) => id !== past[0]);
    const known = CATEGORIES.find((c) => c.key === suggestCategory(line.description, line.direction));
    const agrees = !!known && isSureCategory(known.key) && accountFor(known, chart)?.id === account.id;
    const hold = holdReason(line.description, line.direction);
    const check = hold === 'health' || (hold === 'personal' && account.accountType !== 'EQUITY');
    const sure = !mixed && !check && (agrees || past.length >= history.after) ? 'high' : 'medium';
    const why = mixed ? 'mixed' : isPayout(line.description, line.direction) ? 'payout' : undefined;
    return { account, suggestion: { by: 'you', sure, ...(why && { why: why as Suggestion['why'] }) } };
  }

  private async recordedPayments(organizationId: string, lines: Line[]): Promise<Date[]> {
    if (!lines.some((l) => isPayout(l.description, l.direction))) return [];
    const rows = await this.prisma.customerPayment.findMany({ where: { organizationId }, select: { paymentDate: true } });
    return rows.map((r) => r.paymentDate);
  }

  private chart(organizationId: string): Promise<Account[]> {
    return this.prisma.account.findMany({
      where: { organizationId, isActive: true },
      select: { id: true, accountNumber: true, name: true, accountType: true, isActive: true, parentId: true },
      orderBy: { accountNumber: 'asc' },
    });
  }

  private async reviewLines(organizationId: string): Promise<Line[]> {
    const rows = await this.prisma.bankTransaction.findMany({
      where: { bankAccount: { organizationId }, status: 'UNMATCHED', matchedJournalId: null, excludeFromReconciliation: false },
      select: {
        id: true,
        description: true,
        amount: true,
        transactionType: true,
        transactionDate: true,
        merchantName: true,
        categoryAccountId: true,
        category: true,
        metadata: true,
      },
      orderBy: { transactionDate: 'desc' },
    });
    return rows.map((r) => ({
      id: r.id,
      description: r.description || '',
      direction: r.transactionType === 'CREDIT' ? 'CREDIT' : 'DEBIT',
      date: r.transactionDate,
      cents: Math.round(Number(r.amount) * 100),
      key: vendorKey(r.description || ''),
      storedKey: r.merchantName,
      accountId: r.categoryAccountId,
      accountName: r.category,
      metadata: r.metadata && typeof r.metadata === 'object' && !Array.isArray(r.metadata) ? (r.metadata as Record<string, unknown>) : {},
    }));
  }

  async groups(organizationId: string, inLedger: Set<string>) {
    const [settings, chart, picks, waiting] = await Promise.all([
      this.settings(organizationId),
      this.prisma.account.findMany({ where: { organizationId }, select: { id: true, accountNumber: true, name: true, accountType: true, isActive: true } }),
      this.picks(organizationId),
      this.reviewLines(organizationId),
    ]);
    const homes = await this.homeBills(organizationId, waiting, chart, settings);
    const lines = waiting.filter((l) => !homes.has(l.id));
    const recorded = await this.recordedPayments(organizationId, lines);
    const accounts = new Map(chart.map((a) => [a.id, a]));
    const after = groupAfter(settings);
    const { groups, mixed } = groupLines(picks, lines.map((l) => groupLine(l, recorded, inLedger.has(l.id))), after, ownerAccounts(chart));
    const byId = new Map(lines.map((l) => [l.id, l]));
    const view = (id: string) => {
      const l = byId.get(id)!;
      return { id, date: l.date, description: l.description, amount: l.cents / 100 };
    };
    const sum = (ids: string[]) => ids.reduce((total, id) => total + byId.get(id)!.cents, 0) / 100;
    const accountView = (id: string | null) => {
      const a = id ? accounts.get(id) : undefined;
      return a ? { id: a.id, number: a.accountNumber, name: a.name } : null;
    };
    return {
      after,
      groups: groups
        .filter((g) => accounts.get(g.accountId)?.isActive !== false)
        .map((g) => ({
          key: g.key,
          name: g.name,
          direction: g.direction,
          account: accountView(g.accountId),
          picks: g.picks,
          count: g.lines.length,
          total: sum(g.lines),
          lines: g.lines.map(view),
          aside: g.aside.map((a) => ({ ...view(a.id), why: a.why })),
        })),
      mixed: mixed.map((m) => ({
        key: m.key,
        name: m.name,
        direction: m.direction,
        choices: m.choices.map((c) => ({ account: accountView(c.accountId), count: c.count })),
        count: m.lines.length,
        total: sum(m.lines),
        lines: m.lines.map(view),
      })),
    };
  }

  async setGroupAfter(organizationId: string, after: number) {
    const settings = await this.settings(organizationId);
    await this.prisma.organization.update({
      where: { id: organizationId },
      data: { settings: { ...settings, bankGroupAfter: after } as Prisma.InputJsonObject },
    });
    return { after };
  }

  private async settings(organizationId: string): Promise<Record<string, unknown>> {
    const org = await this.prisma.organization.findUnique({ where: { id: organizationId }, select: { settings: true } });
    const settings = org?.settings;
    return settings && typeof settings === 'object' && !Array.isArray(settings) ? (settings as Record<string, unknown>) : {};
  }

  private async picks(organizationId: string): Promise<Pick[]> {
    const rows = await this.prisma.bankTransaction.findMany({
      where: { bankAccount: { organizationId }, ...DONE },
      select: { description: true, transactionType: true, status: true, categoryAccountId: true, matchMethod: true, metadata: true },
      orderBy: { updatedAt: 'desc' },
      take: 5000,
    });
    return rows
      .filter((r) => r.status === 'EXCLUDED' || (r.categoryAccountId && !r.matchMethod && !readSplit(r.metadata)))
      .map((r) => ({
        description: r.description ?? '',
        direction: r.transactionType === 'CREDIT' ? 'CREDIT' : 'DEBIT',
        accountId: r.status === 'EXCLUDED' ? null : r.categoryAccountId,
        hint: textOf(r.metadata, 'vendor'),
      }));
  }

  private async history(organizationId: string): Promise<History> {
    const [settings, picks] = await Promise.all([this.settings(organizationId), this.picks(organizationId)]);
    const past = new Map<string, (string | null)[]>();
    for (const pick of picks) {
      const at = historyKey(pick);
      if (!at) continue;
      const seen = past.get(at) ?? [];
      if (seen.length < PICKS_KEPT) seen.push(pick.accountId);
      past.set(at, seen);
    }
    return { after: groupAfter(settings), past, picks };
  }

  private async save(lines: Line[], verdicts: Map<string, Verdict>) {
    const groups = new Map<string, { ids: string[]; data: Prisma.BankTransactionUncheckedUpdateManyInput }>();
    for (const line of lines) {
      const v = verdicts.get(line.id);
      if (!v) continue;
      const metadata = { ...withSplit(line.metadata, v.split ?? null), suggestion: v.suggestion, ...(v.payout && { payout: v.payout }), ...(v.vendor && { vendor: v.vendor }) };
      const same =
        line.accountId === (v.account?.id ?? null) &&
        !v.payout &&
        sameSplit(readSplit(line.metadata), v.split ?? null) &&
        line.storedKey === line.key &&
        sameSuggestion(line.metadata.suggestion as Suggestion | undefined, v.suggestion);
      if (same) continue;
      const data = {
        categoryAccountId: v.account?.id ?? null,
        category: v.account?.name ?? null,
        merchantName: line.key,
        metadata: metadata as Prisma.InputJsonObject,
      };
      const at = JSON.stringify(data);
      const group = groups.get(at) ?? { ids: [] as string[], data };
      group.ids.push(line.id);
      groups.set(at, group);
    }
    for (const { ids, data } of groups.values()) {
      for (let i = 0; i < ids.length; i += 500) {
        await this.prisma.bankTransaction.updateMany({
          where: { id: { in: ids.slice(i, i + 500) }, status: 'UNMATCHED', matchedJournalId: null },
          data,
        });
      }
    }
  }
}
