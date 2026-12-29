import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { renderWithProviders, screen, waitFor, fireEvent, within } from './utils';
import { BankFeedReview } from '../pages/BankFeedReview';
import { homeParts } from '../lib/homeOffice';
import { useAuth } from '../stores/authStore';

const B = '/organizations/org1/bank-transactions';
const accounts = [
  { id: 'cash', accountNumber: '1010', name: 'Checking Account', accountType: 'ASSET', normalBalance: 'DEBIT' },
  { id: 'draws', accountNumber: '3200', name: "Owner's Draws", accountType: 'EQUITY', normalBalance: 'DEBIT' },
  { id: 'util', accountNumber: '6300', name: 'Utilities', accountType: 'EXPENSE', normalBalance: 'DEBIT' },
  { id: 'office', accountNumber: '6400', name: 'Office Supplies', accountType: 'EXPENSE', normalBalance: 'DEBIT' },
];
const line = { transactionDate: '2026-12-28T00:00:00.000Z', transactionType: 'DEBIT', amount: '250.0000', status: 'UNMATCHED', categoryAccountId: null };
const share = { officeSqFt: 400, homeSqFt: 1500 };
const office = { ...share, ownerAccountId: 'draws', bills: [{ name: 'Duke Energy', accountId: 'util', seen: 3 }] };
const duke = {
  ...line,
  id: 'd1',
  description: 'DUKE ENERGY',
  categoryAccountId: 'util',
  metadata: { suggestion: { by: 'you', sure: 'high', why: 'home-office' }, split: { parts: homeParts(25000, 'util', office), homeOffice: share } },
};

type Call = { path: string; method: string; body: any };
let calls: Call[];
function serve(review: object[], routes: Record<string, unknown> = {}) {
  calls = [];
  const all: Record<string, unknown> = {
    '/organizations/org1/accounts': accounts,
    '/organizations/org1/bank-accounts': [],
    [`${B}?status=UNMATCHED&take=200`]: { items: review, total: review.length },
    [`${B}/match-suggestions`]: {},
    [`${B}/home-office`]: { office },
    [`${B}/confirm`]: { added: 1, skipped: [] },
    ...routes,
  };
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input).replace(/^\/api/, '');
      const path = url.split('?')[0];
      calls.push({ path, method: init?.method ?? 'GET', body: init?.body ? JSON.parse(String(init.body)) : undefined });
      return new Response(JSON.stringify(all[url] ?? all[path] ?? { items: [], total: 0 }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }),
  );
}
const sent = (method: string, path: string) => calls.find((c) => c.method === method && c.path === path)?.body;

beforeEach(() => {
  useAuth.setState({ user: { id: 'u1', email: 'a@example.com', firstName: 'A', lastName: 'B', role: 'ADMIN', organizationId: 'org1' }, suiteDomain: null });
});
afterEach(() => {
  vi.unstubAllGlobals();
  useAuth.setState({ user: null });
});

describe('splitting a bank line', () => {
  it('shows the suggested home share and adds exactly what is shown', async () => {
    serve([duke]);
    renderWithProviders(<BankFeedReview />);
    expect(await screen.findByText('Home bill, split by your office share: 400 of 1,500 sq ft, 26.67%')).toBeInTheDocument();
    expect(await screen.findByText('6300 Utilities')).toBeInTheDocument();
    expect(screen.getByText('$66.67')).toBeInTheDocument();
    expect(screen.getByText('$183.33')).toBeInTheDocument();
    expect(calls.some((c) => c.method === 'POST')).toBe(false);
    fireEvent.click(await screen.findByRole('button', { name: 'Select 1 sure' }));
    fireEvent.click(screen.getByRole('button', { name: 'Add 1 selected' }));
    await waitFor(() =>
      expect(sent('POST', `${B}/confirm`)).toEqual({ lines: [{ id: 'd1', accountId: 'util', parts: [{ accountId: 'util', amount: 66.67 }, { accountId: 'draws', amount: 183.33 }] }] }),
    );
  });

  it('can put the whole line under one account instead', async () => {
    serve([duke]);
    renderWithProviders(<BankFeedReview />);
    fireEvent.click(await screen.findByRole('button', { name: 'Use one account for DUKE ENERGY' }));
    await waitFor(() => expect(screen.getByLabelText('Category for DUKE ENERGY')).toHaveValue('util'));
    fireEvent.click(within(screen.getByLabelText('Category for DUKE ENERGY').closest('tr')!).getByRole('button', { name: 'Add' }));
    await waitFor(() => expect(sent('POST', `${B}/d1/categorize`)).toEqual({ accountId: 'util', whole: true }));
  });

  it('takes parts typed by hand once they add up', async () => {
    serve([{ ...line, id: 'm1', description: 'OFFICE DEPOT' }]);
    renderWithProviders(<BankFeedReview />);
    fireEvent.click(await screen.findByRole('button', { name: 'Split OFFICE DEPOT' }));
    const form = within(screen.getByRole('dialog', { name: 'Split this line' }));
    const save = form.getByRole('button', { name: 'Use this split' });
    await waitFor(() => expect(form.getAllByText('6400 Office Supplies').length).toBeGreaterThan(0));
    fireEvent.change(form.getByLabelText('Account for part 1'), { target: { value: 'office' } });
    fireEvent.change(form.getByLabelText('Amount for part 1'), { target: { value: '200.10' } });
    fireEvent.change(form.getByLabelText('Account for part 2'), { target: { value: 'office' } });
    expect(form.getByRole('status')).toHaveTextContent('Use each account once');
    fireEvent.change(form.getByLabelText('Account for part 2'), { target: { value: 'draws' } });
    expect(form.getByRole('status')).toHaveTextContent('$49.90 left to place');
    expect(save).toBeDisabled();
    fireEvent.change(form.getByLabelText('Amount for part 2'), { target: { value: '49.90' } });
    fireEvent.change(form.getByLabelText('Note for part 2'), { target: { value: 'school desk' } });
    expect(form.getByRole('status')).toHaveTextContent('Adds up');
    fireEvent.click(save);
    fireEvent.click(within((await screen.findByText('OFFICE DEPOT')).closest('tr')!).getByRole('button', { name: 'Add' }));
    await waitFor(() =>
      expect(sent('POST', `${B}/m1/categorize`)).toEqual({ accountId: 'office', parts: [{ accountId: 'office', amount: 200.1 }, { accountId: 'draws', amount: 49.9, note: 'school desk' }] }),
    );
  });

  it('applies the home share to a new company and remembers it when asked', async () => {
    serve([{ ...line, id: 'w1', description: 'CITY WATER WORKS', categoryAccountId: 'util' }], { [`${B}/home-office/bills`]: { office } });
    renderWithProviders(<BankFeedReview />);
    fireEvent.click(await screen.findByRole('button', { name: 'Split CITY WATER WORKS' }));
    const form = within(screen.getByRole('dialog', { name: 'Split this line' }));
    fireEvent.click(await form.findByRole('button', { name: 'Use my home share, 26.67%' }));
    expect(form.getByLabelText('Amount for part 2')).toHaveValue(183.33);
    fireEvent.click(form.getByLabelText('Suggest this for every bill from this company'));
    fireEvent.click(form.getByRole('button', { name: 'Use this split' }));
    await waitFor(() => expect(sent('POST', `${B}/home-office/bills`)).toEqual({ lineId: 'w1', accountId: 'util' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  });
});

describe('the home office share', () => {
  it('is set up from the two areas and the bills', async () => {
    serve([], { [`${B}/home-office`]: { office: null } });
    renderWithProviders(<BankFeedReview />);
    fireEvent.click(await screen.findByRole('button', { name: 'Set up the home office share' }));
    const form = within(screen.getByRole('dialog', { name: 'Home office share' }));
    await waitFor(() => expect(form.getByLabelText('Account for your part')).toHaveValue('draws'));
    fireEvent.change(form.getByLabelText('Office square feet'), { target: { value: '1500' } });
    fireEvent.change(form.getByLabelText('Home square feet'), { target: { value: '400' } });
    expect(form.getByRole('button', { name: 'Save' })).toBeDisabled();
    fireEvent.change(form.getByLabelText('Office square feet'), { target: { value: '400' } });
    fireEvent.change(form.getByLabelText('Home square feet'), { target: { value: '1500' } });
    expect(form.getByText("The company's share is 400 of 1,500 sq ft, 26.67%")).toBeInTheDocument();
    fireEvent.click(form.getByRole('button', { name: 'Add a bill' }));
    expect(form.getByRole('button', { name: 'Save' })).toBeDisabled();
    fireEvent.change(form.getByLabelText('Home bill 1'), { target: { value: 'Duke Energy' } });
    fireEvent.change(form.getByLabelText('Account for home bill 1'), { target: { value: 'util' } });
    fireEvent.click(form.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(sent('PUT', `${B}/home-office`)).toEqual({ ...share, ownerAccountId: 'draws', bills: [{ name: 'Duke Energy', accountId: 'util' }] }));
  });
});
