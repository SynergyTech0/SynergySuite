import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { renderWithProviders, screen, waitFor, fireEvent } from './utils';
import { Reports } from '../pages/Reports';
import { Customers } from '../pages/Customers';
import { JournalEntries } from '../pages/JournalEntries';
import { Payroll } from '../pages/Payroll';
import { useAuth } from '../stores/authStore';
import { rangeDates, toCsv, toTable } from '../lib/reports';

const user = { id: 'u1', email: 'a@example.com', firstName: 'A', lastName: 'B', role: 'ADMIN', organizationId: 'org1' };
const emptyList = { items: [], total: 0, page: 1, pageSize: 50, totalPages: 0 };

const incomeStatement = {
  reportType: 'INCOME_STATEMENT',
  periodStart: '2026-12-01',
  periodEnd: '2026-12-31',
  sections: {
    revenue: { title: 'Revenue', total: 1200, accounts: [{ subType: 'OPERATING_REVENUE', subtotal: 1200, accounts: [{ name: 'Software licenses', balance: 1200 }] }] },
    costOfGoodsSold: { title: 'Cost of Goods Sold', total: 0, accounts: [] },
    grossProfit: { title: 'Gross Profit', amount: 1200 },
    operatingExpenses: { title: 'Operating Expenses', total: 200, accounts: [{ subType: 'OPERATING_EXPENSE', subtotal: 200, accounts: [{ name: 'Hosting', balance: 200 }] }] },
    otherExpenses: { title: 'Other Expenses', total: 0, accounts: [] },
  },
  totals: { netIncome: 1000 },
};

type Call = { path: string; method: string; body: any };

function api(routes: Record<string, unknown>, calls: Call[] = []) {
  return vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const path = String(input).replace(/^\/api/, '').split('?')[0];
    calls.push({ path, method: init?.method ?? 'GET', body: init?.body ? JSON.parse(String(init.body)) : undefined });
    const key = Object.keys(routes).find((k) => path.endsWith(k));
    const body = key ? routes[key] : emptyList;
    return new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } });
  });
}

beforeEach(() => {
  useAuth.setState({ user, suiteDomain: null });
});

afterEach(() => {
  vi.unstubAllGlobals();
  useAuth.setState({ user: null });
});

describe('report helpers', () => {
  it('works out month, quarter and year ranges', () => {
    const now = new Date(2026, 11, 29);
    expect(rangeDates('this-month', now)).toEqual({ start: '2026-12-01', end: '2026-12-31' });
    expect(rangeDates('last-month', now)).toEqual({ start: '2026-11-01', end: '2026-11-30' });
    expect(rangeDates('this-quarter', now)).toEqual({ start: '2026-10-01', end: '2026-12-31' });
    expect(rangeDates('last-year', now)).toEqual({ start: '2025-01-01', end: '2025-12-31' });
  });

  it('turns the profit and loss into rows and CSV', () => {
    const t = toTable('income-statement', incomeStatement);
    const labels = t.rows.map((r) => r.cells[0]);
    expect(labels).toContain('Software licenses');
    expect(t.rows.at(-1)?.cells).toEqual(['Net income', 1000]);
    const csv = toCsv(t, 'Synergy P&L', 'Dec 1 to Dec 31');
    expect(csv).toContain('Hosting,200.00');
    expect(csv.split('\n')[0]).toBe('Synergy P&L');
  });
});

describe('screens that used to do nothing', () => {
  it('opens a real profit and loss from the Reports page', async () => {
    vi.stubGlobal('fetch', api({ '/reports/income-statement': incomeStatement, '/organizations/org1': { id: 'org1', name: 'Synergy Technologies Inc.' } }));
    renderWithProviders(<Reports />);
    fireEvent.click(screen.getByText('Profit and Loss'));
    await waitFor(() => expect(screen.getByText('Software licenses')).toBeInTheDocument());
    expect(screen.getByText('Net income')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /CSV/ })).toBeEnabled();
  });

  it('adds a customer', async () => {
    const calls: Call[] = [];
    vi.stubGlobal('fetch', api({ '/invoices': emptyList }, calls));
    renderWithProviders(<Customers />);
    fireEvent.click(screen.getByRole('button', { name: /Add Customer/ }));
    const dialog = await screen.findByRole('dialog');
    fireEvent.change(dialog.querySelector('input')!, { target: { value: 'Acme Hospital' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add customer' }));
    await waitFor(() => expect(calls.some((c) => c.method === 'POST' && c.path === '/organizations/org1/customers')).toBe(true));
    const post = calls.find((c) => c.method === 'POST')!;
    expect(post.body).toMatchObject({ name: 'Acme Hospital', paymentTerms: 30 });
  });

  it('only saves a journal entry once it balances, then posts it', async () => {
    const calls: Call[] = [];
    const accounts = [
      { id: 'a1', accountNumber: '1000', name: 'Checking', accountType: 'ASSET', normalBalance: 'DEBIT' },
      { id: 'a2', accountNumber: '3000', name: 'Owner equity', accountType: 'EQUITY', normalBalance: 'CREDIT' },
    ];
    vi.stubGlobal('fetch', api({ '/accounts': accounts, '/journals': { id: 'j1' }, '/journals/j1/post': { id: 'j1' } }, calls));
    renderWithProviders(<JournalEntries />);
    fireEvent.click(screen.getByRole('button', { name: /New Entry/ }));
    await screen.findByRole('dialog');
    await waitFor(() => expect(screen.getAllByText('1000 Checking').length).toBeGreaterThan(0));
    const selects = screen.getAllByLabelText('Account');
    fireEvent.change(selects[0], { target: { value: 'a1' } });
    fireEvent.change(selects[1], { target: { value: 'a2' } });
    fireEvent.change(screen.getAllByLabelText('Debit')[0], { target: { value: '500' } });
    const save = screen.getByRole('button', { name: 'Save and post' });
    expect(save).toBeDisabled();
    fireEvent.change(screen.getAllByLabelText('Credit')[1], { target: { value: '500' } });
    expect(save).toBeEnabled();
    fireEvent.click(save);
    await waitFor(() => expect(calls.some((c) => c.path === '/organizations/org1/journals/j1/post')).toBe(true));
    const create = calls.find((c) => c.method === 'POST' && c.path === '/organizations/org1/journals')!;
    expect(create.body.lines).toEqual([
      { accountId: 'a1', debit: 500, credit: undefined, description: undefined },
      { accountId: 'a2', debit: undefined, credit: 500, description: undefined },
    ]);
  });
});

describe('payroll', () => {
  it('sends people to HR to run payroll', async () => {
    vi.stubGlobal('fetch', api({ '/payroll/runs': { runs: [], total: 0 } }));
    useAuth.setState({ user, suiteDomain: 'suite.example' });
    renderWithProviders(<Payroll />);
    expect(await screen.findByText('No payroll runs yet.')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Run payroll in HR' }).getAttribute('href')).toBe('https://hr.suite.example');
  });
});
