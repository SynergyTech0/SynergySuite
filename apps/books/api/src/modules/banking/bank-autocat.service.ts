import { BadRequestException, Injectable, Logger } from '@nestjs/common';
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
import { holdReason, isPayout, vendorKey, type Direction, type HoldReason } from './bank-text';

export type Suggestion = {
  by: 'you' | 'vendor' | 'ai' | 'none';
  sure: 'high' | 'medium' | 'low';
  why?: HoldReason | 'left-out' | 'mixed' | 'payout-recorded';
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
type Verdict = { account?: Account; suggestion: Suggestion; payout?: PayoutSplit };

const DONE: Prisma.BankTransactionWhereInput = { status: { in: ['CLEARED', 'MATCHED', 'RECONCILED', 'EXCLUDED'] } };
const HISTORY = 3;
const PAYOUT_WINDOW = 14 * 86_400_000;

const coveredBy = (line: Line, recorded: Date[]) =>
  recorded.some((d) => d.getTime() <= line.date.getTime() + 86_400_000 && line.date.getTime() - d.getTime() <= PAYOUT_WINDOW);

const sameSuggestion = (a: Suggestion | undefined, b: Suggestion) =>
  !!a && a.by === b.by && a.sure === b.sure && a.why === b.why && !!a.asked === !!b.asked;

@Injectable()
export class BankAutoCategorizeService {
  private readonly logger = new Logger(BankAutoCategorizeService.name);
  private readonly asking = new Set<string>();

  constructor(private readonly prisma: PrismaService) {}

  async run(organizationId: string, useAi = false) {
    const chart = await this.chart(organizationId);
    const lines = (await this.reviewLines(organizationId)).filter((l) => !l.accountId || !l.metadata.suggestion || isPayout(l.description, l.direction));
    const history = await this.history(organizationId, lines);
    const verdicts = new Map<string, Verdict>();
    const recorded = await this.recordedPayments(organizationId, lines);
    for (const line of lines) verdicts.set(line.id, this.settle(line, chart, history, recorded));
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
    const waiting = aiSource() !== 'off' && aiCompany(organizationId) ? (await this.openQuestions(organizationId)).lines : 0;
    return {
      total: lines.length,
      categorized,
      aiCategorized,
      remaining: lines.length - categorized - aiCategorized,
      waitingForAi: waiting,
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
    const lines = (await this.reviewLines(organizationId)).filter((l) => l.key && wanted.has(l.key));
    if (!lines.length) return 0;
    const chart = await this.chart(organizationId);
    const history = await this.history(organizationId, lines);
    const recorded = await this.recordedPayments(organizationId, lines);
    const verdicts = new Map<string, Verdict>();
    for (const line of lines) {
      if (isPayout(line.description, line.direction) && (!payoutsAreIncome() || coveredBy(line, recorded))) continue;
      const learned = this.fromHistory(line, chart, history);
      if (learned) verdicts.set(line.id, learned);
    }
    await this.save(lines, verdicts);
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
      });
    }
    await this.save(lines, verdicts);
    return categorized;
  }

  private settle(line: Line, chart: Account[], history: Map<string, (string | null)[]>, recorded: Date[]): Verdict {
    const payout = isPayout(line.description, line.direction);
    if (payout && coveredBy(line, recorded)) return { suggestion: { by: 'none', sure: 'low', why: 'payout-recorded' } };
    if (payout && !payoutsAreIncome()) return { suggestion: { by: 'none', sure: 'low', why: 'payout' } };
    const learned = this.fromHistory(line, chart, history);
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

  private fromHistory(line: Line, chart: Account[], history: Map<string, (string | null)[]>): Verdict | null {
    const past = line.key ? history.get(`${line.direction}|${line.key}`) : undefined;
    if (!past?.length) return null;
    if (past[0] === null) return { suggestion: { by: 'you', sure: 'low', why: 'left-out' } };
    const account = chart.find((a) => a.id === past[0]);
    if (!account) return null;
    if (isPayout(line.description, line.direction)) return { account, suggestion: { by: 'you', sure: 'medium', why: 'payout' } };
    const mixed = past.some((id) => id !== past[0]);
    return { account, suggestion: { by: 'you', sure: mixed ? 'medium' : 'high', ...(mixed && { why: 'mixed' as const }) } };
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

  private async history(organizationId: string, lines: Line[]): Promise<Map<string, (string | null)[]>> {
    const keys = [...new Set(lines.map((l) => l.key).filter((k): k is string => !!k))];
    const found = new Map<string, (string | null)[]>();
    if (!keys.length) return found;
    const rows = await this.prisma.bankTransaction.findMany({
      where: { bankAccount: { organizationId }, merchantName: { in: keys }, ...DONE },
      select: { merchantName: true, transactionType: true, status: true, categoryAccountId: true, matchMethod: true },
      orderBy: { updatedAt: 'desc' },
    });
    for (const r of rows) {
      if (r.status !== 'EXCLUDED' && (!r.categoryAccountId || r.matchMethod)) continue;
      const at = `${r.transactionType === 'CREDIT' ? 'CREDIT' : 'DEBIT'}|${r.merchantName}`;
      const past: (string | null)[] = found.get(at) ?? [];
      if (past.length < HISTORY) past.push(r.status === 'EXCLUDED' ? null : r.categoryAccountId);
      found.set(at, past);
    }
    return found;
  }

  private async save(lines: Line[], verdicts: Map<string, Verdict>) {
    const groups = new Map<string, { ids: string[]; data: Prisma.BankTransactionUncheckedUpdateManyInput }>();
    for (const line of lines) {
      const v = verdicts.get(line.id);
      if (!v) continue;
      const metadata = { ...line.metadata, suggestion: v.suggestion, ...(v.payout && { payout: v.payout }) };
      const same =
        line.accountId === (v.account?.id ?? null) &&
        !v.payout &&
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
