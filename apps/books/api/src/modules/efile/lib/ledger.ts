import type { Source } from './figure';
import type { AccountActivity, ReturnLine } from './form-1120';

export interface LedgerAccount {
  id: string;
  number: string;
  name: string;
  type: AccountActivity['type'];
}

export interface LedgerEntry {
  id: string;
  accountId: string;
  date: string;
  debit: number;
  credit: number;
  closing: boolean;
  label: string;
}

const DEBIT_SIDE = new Set(['ASSET', 'EXPENSE']);

export function ledgerActivity(accounts: LedgerAccount[], entries: LedgerEntry[], lines: Map<string, ReturnLine>, year: number): AccountActivity[] {
  const from = `${year}-01-01`;
  const to = `${year}-12-31`;
  const byAccount = new Map<string, LedgerEntry[]>();
  for (const e of entries) if (e.date <= to) byAccount.set(e.accountId, [...(byAccount.get(e.accountId) ?? []), e]);

  let openProfit = 0;
  let closeProfit = 0;
  const activity = accounts.map((a): AccountActivity => {
    const mine = byAccount.get(a.id) ?? [];
    const net = (e: LedgerEntry): number => (DEBIT_SIDE.has(a.type) ? e.debit - e.credit : e.credit - e.debit);
    const opening = mine.filter((e) => e.date < from).reduce((t, e) => t + net(e), 0);
    const closing = mine.reduce((t, e) => t + net(e), 0);
    const income = a.type === 'REVENUE' || a.type === 'EXPENSE';
    if (income) {
      const sign = a.type === 'REVENUE' ? 1 : -1;
      openProfit += sign * opening;
      closeProfit += sign * closing;
    }
    const sources: Source[] = income
      ? mine.filter((e) => e.date >= from && !e.closing && net(e) !== 0).map((e) => ({ kind: 'journal', id: e.id, cents: net(e), label: `${e.date} ${e.label}`.trim() }))
      : [];
    return { accountId: a.id, number: a.number, name: a.name, type: a.type, line: lines.get(a.id) ?? null, opening: income ? 0 : opening, closing: income ? 0 : closing, entries: sources };
  });
  if (openProfit || closeProfit) {
    activity.push({ accountId: 'profit-not-closed', number: '', name: 'Profit not yet moved to retained earnings', type: 'EQUITY', line: 'L25', opening: openProfit, closing: closeProfit, entries: [] });
  }
  return activity;
}
