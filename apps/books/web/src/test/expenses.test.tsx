import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { renderWithProviders, screen, waitFor, fireEvent, within } from './utils';
import { Expenses } from '../pages/Expenses';
import { Bills } from '../pages/Bills';
import { NewBill } from '../pages/NewBill';
import { BankFeedReview } from '../pages/BankFeedReview';
import { useAuth } from '../stores/authStore';
import { expensesCsv, expenseState } from '../lib/expenses';
import { formatDate, today } from '../lib/format';
import type { Expense } from '../hooks/useExpenses';

const user = { id: 'u1', email: 'a@example.com', firstName: 'A', lastName: 'B', role: 'ADMIN', organizationId: 'org1' };
const O = '/organizations/org1';
const accounts = [
  { id: 'cash', accountNumber: '1010', name: 'Checking Account', accountType: 'ASSET', normalBalance: 'DEBIT' },
  { id: 'loan', accountNumber: '2500', name: 'Long-term Debt', accountType: 'LIABILITY', normalBalance: 'CREDIT' },
  { id: 'rev', accountNumber: '4000', name: 'Revenue', accountType: 'REVENUE', normalBalance: 'CREDIT' },
  { id: 'office', accountNumber: '6400', name: 'Office Supplies', accountType: 'EXPENSE', normalBalance: 'DEBIT' },
];
const expense = (over: Partial<Expense>): Expense => ({
  id: 'e1',
  expenseNumber: 'EXP-2026-00001',
  expenseDate: '2026-12-28T00:00:00.000Z',
  merchant: 'Paper Shop',
  description: 'Paper Shop',
  amount: '42.1700',
  status: 'SUBMITTED',
  notes: null,
  accountId: 'office',
  account: { id: 'office', accountNumber: '6400', name: 'Office Supplies' },
  paidFromAccountId: 'cash',
  reimbursable: false,
  submittedBy: 'a@example.com',
  approvedBy: null,
  decisionNote: null,
  reimbursedAt: null,
  reimbursementBatch: null,
  createdBy: 'u1',
  receipt: null,
  ...over,
});

type Call = { path: string; method: string; body: any };
let calls: Call[];

function serve(routes: Record<string, unknown>) {
  calls = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input).replace(/^\/api/, '');
      const path = url.split('?')[0];
      calls.push({ path, method: init?.method ?? 'GET', body: init?.body ? JSON.parse(String(init.body)) : undefined });
      const body = routes[url] ?? routes[path] ?? { items: [], total: 0 };
      return new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }),
  );
}
const sent = (method: string, path: string) => calls.find((c) => c.method === method && c.path === path);

beforeEach(() => {
  window.history.replaceState({}, '', '/');
  useAuth.setState({ user, suiteDomain: null });
});
afterEach(() => {
  vi.unstubAllGlobals();
  useAuth.setState({ user: null });
});

describe('dates', () => {
  it('shows a saved day as that day in every time zone', () => {
    expect(formatDate('2026-12-29T00:00:00.000Z')).toBe('Dec 29, 2026');
    expect(formatDate('2026-12-29')).toBe('Dec 29, 2026');
  });
  it('uses the local day for today', () => {
    expect(today(new Date(2026, 11, 29, 23, 30))).toBe('2026-12-29');
  });
});

describe('expense helpers', () => {
  it('sorts expenses into states', () => {
    expect(expenseState(expense({}))).toBe('waiting');
    expect(expenseState(expense({ status: 'APPROVED' }))).toBe('done');
    expect(expenseState(expense({ status: 'APPROVED', reimbursable: true }))).toBe('owed');
    expect(expenseState(expense({ status: 'APPROVED', reimbursable: true, reimbursedAt: '2026-12-29' }))).toBe('done');
    expect(expenseState(expense({ status: 'REJECTED' }))).toBe('rejected');
  });
  it('keeps spreadsheet formulas in a merchant name from running', () => {
    expect(expensesCsv([expense({ merchant: '=HYPERLINK("x")' })]).split('\n')[1]).toContain(`"'=HYPERLINK(""x"")"`);
  });
});

describe('Expenses page', () => {
  it('submits an expense the company paid', async () => {
    serve({ [`${O}/accounts`]: accounts, [`${O}/expenses`]: { items: [], total: 0, canApprove: true } });
    renderWithProviders(<Expenses />);
    fireEvent.click(screen.getByRole('button', { name: /New expense/ }));
    const dialog = within(await screen.findByRole('dialog'));
    const submit = dialog.getByRole('button', { name: 'Submit expense' });
    fireEvent.change(dialog.getByLabelText('Merchant'), { target: { value: 'Paper Shop' } });
    fireEvent.change(dialog.getByLabelText('Amount'), { target: { value: '42.17' } });
    fireEvent.change(dialog.getByLabelText('Date'), { target: { value: '2026-12-28' } });
    await waitFor(() => expect(dialog.getByText('6400 Office Supplies')).toBeInTheDocument());
    expect(dialog.queryByText('2500 Long-term Debt')).toBeNull();
    fireEvent.change(dialog.getByLabelText('Expense account'), { target: { value: 'office' } });
    expect(submit).toBeDisabled();
    fireEvent.change(dialog.getByLabelText('Paid from'), { target: { value: 'cash' } });
    expect(submit).toBeEnabled();
    fireEvent.click(submit);
    await waitFor(() => expect(sent('POST', `${O}/expenses`)).toBeTruthy());
    expect(sent('POST', `${O}/expenses`)!.body).toEqual({
      expenseDate: '2026-12-28',
      merchant: 'Paper Shop',
      amount: 42.17,
      accountId: 'office',
      reimbursable: false,
      paidFromAccountId: 'cash',
    });
  });

  it('approves, and pays back only what is ticked', async () => {
    const items = [
      expense({}),
      expense({ id: 'e2', expenseNumber: 'EXP-2026-00002', status: 'APPROVED', reimbursable: true, amount: 10 }),
      expense({ id: 'e3', expenseNumber: 'EXP-2026-00003', status: 'APPROVED', reimbursable: true, amount: 5 }),
    ];
    serve({ [`${O}/accounts`]: accounts, [`${O}/expenses`]: { items, total: 3, canApprove: true } });
    renderWithProviders(<Expenses />);
    fireEvent.click(await screen.findByRole('button', { name: /^Approve/ }));
    await waitFor(() => expect(sent('PUT', `${O}/expenses/e1/approve`)).toBeTruthy());
    fireEvent.click(screen.getByLabelText('Pay back EXP-2026-00002'));
    fireEvent.click(screen.getByRole('button', { name: 'Pay back $10.00' }));
    const dialog = within(await screen.findByRole('dialog'));
    await waitFor(() => expect(dialog.getByText('1010 Checking Account')).toBeInTheDocument());
    fireEvent.change(dialog.getByLabelText('Paid from'), { target: { value: 'cash' } });
    fireEvent.click(dialog.getByRole('button', { name: 'Record as paid back' }));
    await waitFor(() => expect(sent('POST', `${O}/expenses/reimburse`)).toBeTruthy());
    expect(sent('POST', `${O}/expenses/reimburse`)!.body).toMatchObject({ ids: ['e2'], paidFromAccountId: 'cash' });
  });

  it('hides approval from people who cannot approve', async () => {
    serve({ [`${O}/accounts`]: accounts, [`${O}/expenses`]: { items: [expense({})], total: 1, canApprove: false } });
    renderWithProviders(<Expenses />);
    await screen.findByText('Paper Shop');
    expect(screen.queryByRole('button', { name: /^Approve/ })).toBeNull();
    expect(screen.getByLabelText('Edit EXP-2026-00001')).toBeInTheDocument();
  });
});

describe('Bills', () => {
  const bill = { id: 'b1', billNumber: 'BILL-1', billDate: '2026-12-20', dueDate: '2099-01-20', totalAmount: 150, amountPaid: 0, amountDue: 150, vendorId: 'v1' };

  it('approves a draft and records a payment on an approved bill', async () => {
    serve({
      [`${O}/accounts`]: accounts,
      [`${O}/bills`]: { items: [{ ...bill, status: 'DRAFT' }, { ...bill, id: 'b2', billNumber: 'BILL-2', status: 'APPROVED' }], total: 2 },
    });
    renderWithProviders(<Bills />);
    fireEvent.click(await screen.findByRole('button', { name: /Approve/ }));
    await waitFor(() => expect(sent('POST', `${O}/bills/b1/approve`)).toBeTruthy());
    fireEvent.click(screen.getByRole('button', { name: /Record payment/ }));
    const dialog = within(await screen.findByRole('dialog'));
    await waitFor(() => expect(dialog.getByText('1010 Checking Account')).toBeInTheDocument());
    fireEvent.change(dialog.getByLabelText('Paid from'), { target: { value: 'cash' } });
    fireEvent.click(dialog.getByRole('button', { name: 'Record payment' }));
    await waitFor(() => expect(sent('POST', `${O}/bills/b2/payment`)).toBeTruthy());
    expect(sent('POST', `${O}/bills/b2/payment`)!.body).toMatchObject({ amount: 150, payFromAccountId: 'cash' });
  });

  it('sends the picked account with each bill line', async () => {
    serve({ [`${O}/accounts`]: accounts, [`${O}/vendors`]: { items: [{ id: 'v1', name: 'Vendor' }], total: 1 } });
    renderWithProviders(<NewBill />);
    await screen.findByText('Vendor', { selector: 'option' });
    await waitFor(() => expect(screen.getAllByText('6400 Office Supplies').length).toBeGreaterThan(0));
    fireEvent.change(screen.getAllByRole('combobox')[0], { target: { value: 'v1' } });
    fireEvent.change(screen.getAllByRole('spinbutton')[1], { target: { value: '25' } });
    const save = screen.getByRole('button', { name: /Save bill/ });
    expect(save).toBeDisabled();
    fireEvent.change(screen.getAllByLabelText('Account')[0], { target: { value: 'office' } });
    expect(save).toBeEnabled();
    fireEvent.click(save);
    await waitFor(() => expect(sent('POST', `${O}/bills`)).toBeTruthy());
    expect(sent('POST', `${O}/bills`)!.body.lines).toEqual([{ description: 'Office Supplies', quantity: 1, unitPrice: 25, accountId: 'office' }]);
  });
});

describe('Bank feed review', () => {
  const line = { transactionDate: '2026-12-29T00:00:00.000Z', amount: 42.17, transactionType: 'DEBIT', status: 'UNMATCHED', categoryAccountId: null };

  it('picks no account by itself, prefills suggestions, and matches entries already in the ledger', async () => {
    serve({
      [`${O}/accounts`]: accounts,
      [`${O}/bank-accounts`]: [],
      [`${O}/bank-transactions?status=UNMATCHED&take=200`]: {
        items: [
          { ...line, id: 't1', description: 'PAPER SHOP' },
          { ...line, id: 't2', description: 'STAPLES', categoryAccountId: 'office' },
          { ...line, id: 't3', description: 'MYSTERY' },
        ],
        total: 3,
      },
      [`${O}/bank-transactions/match-suggestions`]: { t1: { journalId: 'j1', entryNumber: 'GJ-1', date: '2026-12-28', reference: 'EXP-2026-00001' } },
    });
    renderWithProviders(<BankFeedReview />);
    const mystery = await screen.findByLabelText('Category for MYSTERY');
    expect(mystery).toHaveValue('');
    await waitFor(() => expect(screen.getByLabelText('Category for STAPLES')).toHaveValue('office'));
    expect(within(mystery).getByText('2500 Long-term Debt')).toBeInTheDocument();
    expect(within(mystery.closest('tr')!).getByRole('button', { name: /Add/ })).toBeDisabled();
    fireEvent.click(await screen.findByRole('button', { name: /Match/ }));
    await waitFor(() => expect(sent('POST', `${O}/bank-transactions/t1/match`)?.body).toEqual({ journalEntryId: 'j1' }));
  });

  it('shows how sure each suggestion is and adds only the sure ones together', async () => {
    const suggested = (sure: string, by: string, why?: string) => ({ suggestion: { sure, by, why } });
    serve({
      [`${O}/accounts`]: accounts,
      [`${O}/bank-accounts`]: [],
      [`${O}/bank-transactions?status=UNMATCHED&take=200`]: {
        items: [
          { ...line, id: 's1', description: 'STAPLES', categoryAccountId: 'office', metadata: suggested('high', 'you') },
          { ...line, id: 's2', description: 'CORNER CAFE', categoryAccountId: 'office', metadata: suggested('medium', 'ai') },
          { ...line, id: 's3', description: 'ALREADY IN', categoryAccountId: 'office', metadata: suggested('high', 'vendor') },
          { ...line, id: 's4', description: 'GROCER', metadata: suggested('low', 'none', 'personal') },
          { ...line, id: 's5', description: 'STRIPE', transactionType: 'CREDIT', categoryAccountId: 'rev', metadata: { ...suggested('medium', 'vendor', 'payout'), payout: { gross: 10000, fees: 320 } } },
        ],
        total: 5,
      },
      [`${O}/bank-transactions/match-suggestions`]: { s3: { journalId: 'j1', entryNumber: 'GJ-1', date: '2026-12-28' } },
      [`${O}/bank-transactions/confirm`]: { added: 1, skipped: [] },
    });
    renderWithProviders(<BankFeedReview />);
    expect(await screen.findByText('Sure, your last choice')).toBeInTheDocument();
    expect(screen.getByText('Likely, AI suggestion')).toBeInTheDocument();
    expect(screen.getByText('Looks personal')).toBeInTheDocument();
    expect(screen.getByText('Card payout: $100.00 in sales less $3.20 in fees')).toBeInTheDocument();
    fireEvent.click(await screen.findByRole('button', { name: 'Select 1 sure' }));
    fireEvent.click(screen.getByRole('button', { name: 'Add 1 selected' }));
    await waitFor(() => expect(sent('POST', `${O}/bank-transactions/confirm`)?.body).toEqual({ lines: [{ id: 's1', accountId: 'office' }] }));
    expect(await screen.findByText(/Added 1 to the ledger/)).toBeInTheDocument();
  });

  it('adds a group of similar charges together, leaves lines out, and undoes it', async () => {
    const at = '2026-12-01T00:00:00.000Z';
    serve({
      [`${O}/accounts`]: accounts,
      [`${O}/bank-accounts`]: [],
      [`${O}/bank-transactions?status=UNMATCHED&take=200`]: { items: [{ ...line, id: 'g1', description: 'POWER CO' }], total: 4 },
      [`${O}/bank-transactions/match-suggestions`]: {},
      [`${O}/bank-transactions/groups`]: {
        after: 3,
        groups: [
          {
            key: 'k',
            name: 'Power Co',
            direction: 'DEBIT',
            account: { id: 'office', number: '6400', name: 'Office Supplies' },
            picks: 3,
            count: 2,
            total: 30,
            lines: [
              { id: 'g1', date: at, description: 'POWER CO', amount: 10 },
              { id: 'g2', date: at, description: 'POWER-CO 22', amount: 20 },
            ],
            aside: [
              { id: 'g3', date: at, description: 'POWER CO SNACKS', amount: 5, why: 'personal' },
              { id: 'g4', date: at, description: 'POWER CO BILL', amount: 7, why: 'ledger' },
            ],
          },
        ],
        mixed: [{ key: 'm', name: 'Corner Cafe', count: 2, total: 9, choices: [{ account: { id: 'office', number: '6400', name: 'Office Supplies' }, count: 2 }, { account: null, count: 1 }] }],
      },
      [`${O}/bank-transactions/confirm`]: { added: 2, skipped: [] },
      [`${O}/bank-transactions/undo`]: { undone: 2, skipped: [] },
    });
    renderWithProviders(<BankFeedReview />);
    expect(await screen.findByText('2 lines, $30.00')).toBeInTheDocument();
    expect(screen.getByText(/Your picks differ \(2 Office Supplies, 1 left out\)/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Show the lines for Power Co' }));
    expect(screen.getByLabelText(/Include POWER CO BILL/)).toBeDisabled();
    expect(screen.getByLabelText(/Include POWER CO SNACKS/)).not.toBeChecked();
    fireEvent.click(screen.getByLabelText(/Include POWER CO SNACKS/));
    fireEvent.click(screen.getByLabelText(/Include POWER-CO 22/));
    expect(screen.getByText('2 lines, $15.00')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Add 2' }));
    await waitFor(() =>
      expect(sent('POST', `${O}/bank-transactions/confirm`)?.body).toEqual({ lines: [{ id: 'g1', accountId: 'office' }, { id: 'g3', accountId: 'office' }] }),
    );
    fireEvent.click(await screen.findByRole('button', { name: 'Undo' }));
    await waitFor(() => expect(sent('POST', `${O}/bank-transactions/undo`)?.body).toEqual({ ids: ['g1', 'g3'] }));
    expect(await screen.findByText(/Put 2 back in review and voided their entries/)).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Picks before similar charges are grouped'), { target: { value: '5' } });
    await waitFor(() => expect(sent('PUT', `${O}/bank-transactions/groups/after`)?.body).toEqual({ after: 5 }));
  });
});
