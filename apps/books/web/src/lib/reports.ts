import type {
  BalanceSheet,
  CashFlow,
  GeneralLedger,
  IncomeStatement,
  StatementSection,
  TrialBalance,
  ArAging,
} from '../hooks/useIncomeStatement';
import { formatDate } from './format';

export type ReportRow = { cells: (string | number | null)[]; level?: number; bold?: boolean; rule?: boolean };
export type ReportTable = { columns: string[]; numeric: boolean[]; rows: ReportRow[] };

export type ReportId = 'income-statement' | 'balance-sheet' | 'cash-flow' | 'trial-balance' | 'general-ledger' | 'ar-aging' | 'ap-aging';

export const REPORTS: { id: ReportId; name: string; description: string; group: string; range: 'period' | 'asOf' | 'none' }[] = [
  { id: 'income-statement', name: 'Profit and Loss', description: 'Income and expenses over a period', group: 'Financial statements', range: 'period' },
  { id: 'balance-sheet', name: 'Balance Sheet', description: 'What the company owns and owes on a date', group: 'Financial statements', range: 'asOf' },
  { id: 'cash-flow', name: 'Cash Flow', description: 'Where cash came from and went over a period', group: 'Financial statements', range: 'period' },
  { id: 'trial-balance', name: 'Trial Balance', description: 'Every account balance on a date', group: 'Ledger', range: 'asOf' },
  { id: 'general-ledger', name: 'General Ledger', description: 'Every posted line by account over a period', group: 'Ledger', range: 'period' },
  { id: 'ar-aging', name: 'A/R Aging', description: 'Unpaid customer invoices by how late they are', group: 'Who owes whom', range: 'none' },
  { id: 'ap-aging', name: 'A/P Aging', description: 'Unpaid vendor bills by how late they are', group: 'Who owes whom', range: 'none' },
];

export function reportPath(orgId: string, id: ReportId, start: string, end: string): string {
  const base = `/organizations/${orgId}`;
  switch (id) {
    case 'income-statement':
    case 'cash-flow':
    case 'general-ledger':
      return `${base}/reports/${id}?startDate=${start}&endDate=${end}`;
    case 'balance-sheet':
    case 'trial-balance':
      return `${base}/reports/${id}?asOfDate=${end}`;
    case 'ar-aging':
      return `${base}/invoices/aging`;
    case 'ap-aging':
      return `${base}/bills/aging`;
  }
}

const n = (v: unknown) => (typeof v === 'number' ? v : parseFloat(String(v ?? 0)) || 0);

function section(rows: ReportRow[], s: StatementSection | undefined, extra: ReportRow[] = []) {
  if (!s) return;
  rows.push({ cells: [s.title, null], bold: true });
  for (const g of s.accounts ?? []) {
    if (g.subType && (s.accounts?.length ?? 0) > 1) rows.push({ cells: [g.subType.replace(/_/g, ' ').toLowerCase().replace(/^\w/, (c) => c.toUpperCase()), null], level: 1 });
    for (const a of g.accounts ?? []) rows.push({ cells: [a.name, n(a.balance)], level: 2 });
  }
  rows.push(...extra);
  rows.push({ cells: [`Total ${s.title.toLowerCase()}`, n(s.total)], bold: true, rule: true });
}

const AGING: [string, string][] = [
  ['current', 'Current'],
  ['days1to30', '1-30 days'],
  ['days31to60', '31-60 days'],
  ['days61to90', '61-90 days'],
  ['over90', 'Over 90 days'],
];

export function toTable(id: ReportId, data: any): ReportTable {
  const rows: ReportRow[] = [];
  switch (id) {
    case 'income-statement': {
      const d = data as IncomeStatement;
      section(rows, d.sections.revenue);
      section(rows, d.sections.costOfGoodsSold);
      if (d.sections.grossProfit) rows.push({ cells: [d.sections.grossProfit.title, n(d.sections.grossProfit.amount)], bold: true, rule: true });
      section(rows, d.sections.operatingExpenses);
      section(rows, d.sections.otherExpenses);
      const net = d.totals?.netIncome;
      if (net != null) rows.push({ cells: ['Net income', n(net)], bold: true, rule: true });
      return { columns: ['', 'Amount'], numeric: [false, true], rows };
    }
    case 'balance-sheet': {
      const d = data as BalanceSheet;
      section(rows, d.sections.assets);
      section(rows, d.sections.liabilities);
      const eq = d.sections.equity as StatementSection & { retainedEarnings?: number };
      section(rows, eq, eq?.retainedEarnings ? [{ cells: ['Net income to date', n(eq.retainedEarnings)], level: 2 }] : []);
      rows.push({ cells: ['Total liabilities and equity', n(d.sections.liabilities?.total) + n(eq?.total)], bold: true, rule: true });
      return { columns: ['', 'Amount'], numeric: [false, true], rows };
    }
    case 'cash-flow': {
      const d = data as CashFlow;
      for (const s of [d.sections.operatingActivities, d.sections.investingActivities, d.sections.financingActivities]) {
        if (!s) continue;
        rows.push({ cells: [s.title, null], bold: true });
        if (s.netIncome != null) rows.push({ cells: ['Net income', n(s.netIncome)], level: 2 });
        for (const l of [...(s.adjustments ?? []), ...(s.items ?? [])]) rows.push({ cells: [l.description, n(l.amount)], level: 2 });
        rows.push({ cells: [`Net cash from ${s.title.replace(/^cash flows? from /i, '').toLowerCase()}`, n(s.total)], bold: true, rule: true });
      }
      rows.push({ cells: ['Net change in cash', n(d.totals?.netChangeInCash)], bold: true, rule: true });
      return { columns: ['', 'Amount'], numeric: [false, true], rows };
    }
    case 'trial-balance': {
      const d = data as TrialBalance;
      for (const a of d.accounts ?? []) {
        rows.push({
          cells: [a.accountCode ?? a.accountNumber ?? '', a.accountName ?? a.name ?? '', n(a.debitBalance ?? a.debit) || null, n(a.creditBalance ?? a.credit) || null],
        });
      }
      rows.push({ cells: ['', 'Total', n(d.totalDebits), n(d.totalCredits)], bold: true, rule: true });
      return { columns: ['Number', 'Account', 'Debit', 'Credit'], numeric: [false, false, true, true], rows };
    }
    case 'general-ledger': {
      const d = data as GeneralLedger;
      for (const acc of d.accounts ?? []) {
        if (!acc.entries?.length) continue;
        rows.push({ cells: [`${acc.account.code} ${acc.account.name}`, null, null, null, null, null], bold: true });
        for (const e of acc.entries) {
          rows.push({ cells: [formatDate(e.date), e.entryNumber, e.description ?? '', n(e.debit) || null, n(e.credit) || null, n(e.balance)], level: 1 });
        }
        rows.push({ cells: ['', '', 'Total', n(acc.summary.totalDebits), n(acc.summary.totalCredits), n(acc.summary.endingBalance)], bold: true, rule: true });
      }
      return { columns: ['Date', 'Entry', 'Description', 'Debit', 'Credit', 'Balance'], numeric: [false, false, false, true, true, true], rows };
    }
    case 'ar-aging':
    case 'ap-aging': {
      const d = data as ArAging;
      const ap = id === 'ap-aging';
      for (const [key, label] of AGING) {
        const items: any[] = (d.detail as any)?.[key] ?? [];
        if (!items.length) continue;
        rows.push({ cells: [label, null, null, null, null], bold: true });
        for (const i of items) {
          rows.push({
            cells: [ap ? i.vendorName : i.customerName, ap ? i.billNumber : i.invoiceNumber, formatDate(i.dueDate ?? i.billDate ?? i.invoiceDate), i.daysPastDue || null, n(i.balance)],
            level: 1,
          });
        }
        rows.push({ cells: [`Total ${label.toLowerCase()}`, null, null, null, n((d.summary as any)?.[key])], bold: true, rule: true });
      }
      rows.push({ cells: ['Total unpaid', null, null, null, n(d.summary?.total)], bold: true, rule: true });
      return { columns: [ap ? 'Vendor' : 'Customer', ap ? 'Bill' : 'Invoice', 'Due', 'Days late', 'Balance'], numeric: [false, false, false, true, true], rows };
    }
  }
}

const csvCell = (v: string | number | null) => {
  if (v == null) return '';
  const s = typeof v === 'number' ? v.toFixed(2) : v;
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

export function toCsv(t: ReportTable, title: string, subtitle: string): string {
  const lines = [csvCell(title), csvCell(subtitle), '', t.columns.map(csvCell).join(',')];
  for (const r of t.rows) {
    lines.push(r.cells.map((c, i) => csvCell(i === 0 && r.level ? `${'  '.repeat(r.level)}${c ?? ''}` : c)).join(','));
  }
  return lines.join('\n');
}

export type RangeKey = 'this-month' | 'last-month' | 'this-quarter' | 'this-year' | 'last-year' | 'custom';

export const RANGES: { id: RangeKey; name: string }[] = [
  { id: 'this-month', name: 'This month' },
  { id: 'last-month', name: 'Last month' },
  { id: 'this-quarter', name: 'This quarter' },
  { id: 'this-year', name: 'This year to date' },
  { id: 'last-year', name: 'Last year' },
  { id: 'custom', name: 'Custom dates' },
];

const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

export function rangeDates(key: RangeKey, now = new Date()): { start: string; end: string } {
  const y = now.getFullYear();
  const m = now.getMonth();
  switch (key) {
    case 'this-month':
      return { start: iso(new Date(y, m, 1)), end: iso(new Date(y, m + 1, 0)) };
    case 'last-month':
      return { start: iso(new Date(y, m - 1, 1)), end: iso(new Date(y, m, 0)) };
    case 'this-quarter': {
      const q = Math.floor(m / 3) * 3;
      return { start: iso(new Date(y, q, 1)), end: iso(new Date(y, q + 3, 0)) };
    }
    case 'last-year':
      return { start: `${y - 1}-01-01`, end: `${y - 1}-12-31` };
    case 'this-year':
    case 'custom':
    default:
      return { start: `${y}-01-01`, end: iso(now) };
  }
}
