import { Injectable, Logger } from '@nestjs/common';
import { chat, isAiAvailable, loadAiConfig } from '@synergy/ai';
import { v4 as uuidv4 } from 'uuid';
import { PrismaService } from '../../prisma/prisma.service';
import { CATEGORIES, accountFor, freeNumber, suggestCategory } from './bank-categories';

const AI = { prefix: 'BOOKS_' };
const AI_BATCH = 80;

type Line = { id: string; description: string; amount: number; direction: 'CREDIT' | 'DEBIT' };

@Injectable()
export class BankAutoCategorizeService {
  private readonly logger = new Logger(BankAutoCategorizeService.name);

  constructor(private readonly prisma: PrismaService) {}

  async run(organizationId: string, useAi = false) {
    const rows = await this.prisma.bankTransaction.findMany({
      where: {
        bankAccount: { organizationId },
        status: 'UNMATCHED',
        categoryAccountId: null,
        matchedJournalId: null,
        excludeFromReconciliation: false,
      },
      select: { id: true, description: true, amount: true, transactionType: true },
      orderBy: { transactionDate: 'desc' },
    });
    const lines: Line[] = rows.map((r) => ({
      id: r.id,
      description: r.description || '',
      amount: Math.abs(Number(r.amount)),
      direction: r.transactionType === 'CREDIT' ? 'CREDIT' : 'DEBIT',
    }));

    let categorized = 0;
    const unresolved: Line[] = [];
    for (const line of lines) {
      const key = suggestCategory(line.description, line.direction);
      if (key && (await this.suggest(organizationId, line, key))) categorized++;
      else unresolved.push(line);
    }

    const aiUsed = useAi && unresolved.length > 0 && (await isAiAvailable(AI));
    const aiCategorized = aiUsed ? await this.aiPass(organizationId, unresolved.slice(0, AI_BATCH)) : 0;
    return { total: lines.length, categorized, aiCategorized, remaining: unresolved.length - aiCategorized, aiUsed };
  }

  private async suggest(organizationId: string, line: Line, key: string): Promise<boolean> {
    const category = CATEGORIES.find((c) => c.key === key);
    if (!category) return false;
    if ((category.type === 'REVENUE') !== (line.direction === 'CREDIT')) return false;
    const chart = await this.prisma.account.findMany({ where: { organizationId } });
    let account: { id: string } | undefined = accountFor(category, chart);
    if (!account) {
      account = await this.prisma.account.create({
        data: {
          id: uuidv4(),
          organizationId,
          accountNumber: freeNumber(category.number, chart),
          name: category.name,
          accountType: category.type,
          accountSubtype: category.type === 'REVENUE' ? 'OTHER_INCOME' : 'OPERATING_EXPENSE',
          normalBalance: category.type === 'REVENUE' ? 'CREDIT' : 'DEBIT',
          isActive: true,
        },
      });
    }
    const { count } = await this.prisma.bankTransaction.updateMany({
      where: { id: line.id, status: 'UNMATCHED', categoryAccountId: null },
      data: { categoryAccountId: account.id, category: category.name },
    });
    return count > 0;
  }

  private async aiPass(organizationId: string, lines: Line[]): Promise<number> {
    const keys = CATEGORIES.map((c) => `${c.key} (${c.name}, money ${c.type === 'REVENUE' ? 'in' : 'out'})`).join('; ');
    const list = lines
      .map((l, i) => `${i}. "${l.description}" money ${l.direction === 'CREDIT' ? 'in' : 'out'} ${l.amount.toFixed(2)}`)
      .join('\n');
    const system =
      'You suggest categories for business bank transactions. Reply ONLY with a JSON array of ' +
      '{"i": <index>, "category": "<key from the list>"}. Leave out transfers between accounts, loans, owner money ' +
      'and anything you cannot place.';
    let picks: { i: number; category: string }[];
    try {
      const text = await chat({
        system,
        prompt: `Categories: ${keys}\n\nTransactions:\n${list}`,
        maxTokens: 2000,
        config: await loadAiConfig(AI),
      });
      picks = JSON.parse(text.slice(text.indexOf('['), text.lastIndexOf(']') + 1));
    } catch (e) {
      this.logger.warn(`Category suggestions failed: ${(e as Error).message}`);
      return 0;
    }
    let n = 0;
    for (const p of Array.isArray(picks) ? picks : []) {
      const line = lines[p.i];
      if (line && (await this.suggest(organizationId, line, p.category))) n++;
    }
    return n;
  }
}
