import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { matchRules } from './match-rules';
import { TaxLibraryClient } from './tax-library.client';

@Injectable()
export class TaxLibraryService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly library: TaxLibraryClient,
  ) {}

  async forCompany(organizationId: string) {
    if (!this.library.on) return { status: 'off' as const, rules: [], accounts: {} };
    const [{ value, stale }, accounts] = await Promise.all([
      this.library.rules(),
      this.prisma.account.findMany({
        where: { organizationId },
        select: { id: true, name: true, accountType: true, accountSubtype: true },
      }),
    ]);
    const known = new Set(value?.rules.map((r) => r.key));
    return {
      status: value ? (stale ? ('old' as const) : ('ok' as const)) : ('down' as const),
      written: value?.written ?? null,
      reviewedByAccountant: false,
      rules: value?.rules ?? [],
      accounts: Object.fromEntries(
        accounts.map((a) => [a.id, value ? matchRules(a).filter((k) => known.has(k)) : matchRules(a)]).filter(([, keys]) => keys.length),
      ),
    };
  }

  async proof(organizationId: string) {
    const [lines, expenses] = await Promise.all([
      this.prisma.bankTransaction.findMany({
        where: { bankAccount: { organizationId }, inboxReceipts: { some: {} } },
        select: { id: true, matchedJournalId: true },
      }),
      this.prisma.expense.findMany({
        where: { organizationId, receipt: { isNot: null } },
        select: { detail: { select: { journalId: true } } },
      }),
    ]);
    const ids = (list: (string | null | undefined)[]) => [...new Set(list.filter((x): x is string => !!x))];
    return {
      lines: lines.map((l) => l.id),
      journals: ids([...lines.map((l) => l.matchedJournalId), ...expenses.map((e) => e.detail?.journalId)]),
    };
  }
}
