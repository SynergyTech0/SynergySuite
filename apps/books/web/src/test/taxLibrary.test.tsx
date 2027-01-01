import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { renderWithProviders, screen, waitFor, fireEvent, within } from './utils';
import { Expenses } from '../pages/Expenses';
import { BankFeedReview } from '../pages/BankFeedReview';
import { TaxAi } from '../pages/TaxAi';
import { JournalView } from '../components/forms/JournalView';
import { useAuth } from '../stores/authStore';

const O = '/organizations/org1';
const rules = [
  {
    key: 'meals',
    label: 'Business meals',
    treatment: 'Generally 50 percent deductible.',
    proof: ['Receipt with the place, date and amount', 'Who was there'],
    forms: ['Publication 463'],
    authorities: [{ cite: '26 U.S.C. 274(n)', source_url: 'https://law.example.com/274', current_as_of: '2026-12-17' }],
  },
  { key: 'travel', label: 'Travel away from home', treatment: 'Deductible in full.', proof: ['Ticket'], forms: [], authorities: [{ cite: '26 U.S.C. 162(a)' }] },
];
const library = { status: 'ok', written: '2026-12-29', rules, accounts: { tande: ['travel', 'meals'] } };
const account = { id: 'tande', accountNumber: '6800', name: 'Travel and Entertainment', accountType: 'EXPENSE', normalBalance: 'DEBIT' };
const expense = {
  id: 'e1',
  expenseNumber: 'EXP-2026-00001',
  expenseDate: '2026-12-28T00:00:00.000Z',
  merchant: 'Corner Cafe',
  description: 'Corner Cafe',
  amount: '20.00',
  status: 'SUBMITTED',
  accountId: 'tande',
  account,
  receipt: null,
  createdBy: 'u1',
};
const line = {
  id: 't1',
  transactionDate: '2026-12-20',
  description: 'SAMPLE AIRWAYS',
  amount: '300.00',
  transactionType: 'DEBIT',
  status: 'CLEARED',
  categoryAccountId: 'tande',
  categoryAccount: account,
  matchedJournalId: 'j1',
};

let asked: { path: string; body: any }[];
function serve(routes: Record<string, unknown>, broken: string[] = []) {
  asked = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input).replace(/^\/api/, '');
      const path = url.split('?')[0];
      asked.push({ path, body: init?.body ? JSON.parse(String(init.body)) : undefined });
      if (broken.includes(path)) return new Response('{"message":"no"}', { status: 503 });
      return new Response(JSON.stringify(routes[url] ?? routes[path] ?? { items: [], total: 0 }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }),
  );
}
const expenses = { [`${O}/accounts`]: [account], [`${O}/expenses`]: { items: [expense], total: 1, canApprove: true } };

beforeEach(() => useAuth.setState({ user: { id: 'u1', email: 'a@example.com', firstName: 'A', lastName: 'B', role: 'ADMIN', organizationId: 'org1' }, suiteDomain: null }));
afterEach(() => {
  vi.unstubAllGlobals();
  useAuth.setState({ user: null });
});

describe('tax rule on an expense', () => {
  it('shows each rule that fits, its law, the proof to keep and that no accountant reviewed it', async () => {
    serve({ ...expenses, [`${O}/tax-library`]: library });
    renderWithProviders(<Expenses />);
    fireEvent.click(await screen.findByRole('button', { name: 'Tax rule for Corner Cafe' }));
    const box = within(screen.getByRole('dialog'));
    expect(box.getByText(/No accountant has reviewed these rules/)).toBeInTheDocument();
    expect(box.getByText('No receipt attached yet')).toBeInTheDocument();
    expect(box.getAllByRole('heading', { level: 3 }).map((h) => h.textContent)).toEqual(['Travel away from home', 'Business meals']);
    expect(box.getByRole('link', { name: '26 U.S.C. 274(n)' })).toHaveAttribute('href', 'https://law.example.com/274');
    expect(box.getByText(/as of Dec 17, 2026/)).toBeInTheDocument();
    expect(box.getByText('Who was there')).toBeInTheDocument();
  });

  it('keeps the page working when the library is off, broken or unreachable', async () => {
    serve({ ...expenses, [`${O}/tax-library`]: { status: 'off', rules: [], accounts: {} } });
    const off = renderWithProviders(<Expenses />);
    await screen.findByText('Corner Cafe');
    expect(screen.queryByRole('button', { name: /Tax rule/ })).toBeNull();
    off.unmount();

    serve(expenses, [`${O}/tax-library`]);
    const broken = renderWithProviders(<Expenses />);
    await screen.findByText('Corner Cafe');
    await waitFor(() => expect(asked.some((a) => a.path === `${O}/tax-library`)).toBe(true));
    expect(screen.queryByRole('button', { name: /Tax rule/ })).toBeNull();
    expect(screen.getByRole('button', { name: /^Approve/ })).toBeEnabled();
    broken.unmount();

    serve({ ...expenses, [`${O}/tax-library`]: { ...library, status: 'down', rules: [] } });
    renderWithProviders(<Expenses />);
    fireEvent.click(await screen.findByRole('button', { name: 'Tax rule for Corner Cafe' }));
    expect(screen.getByText(/The rest of Books works as usual/)).toBeInTheDocument();
  });
});

describe('tax rule on bank lines and entries', () => {
  it('finds the receipt behind an added bank line', async () => {
    serve({ [`${O}/accounts`]: [account], [`${O}/bank-accounts`]: [], [`${O}/bank-transactions`]: { items: [line], total: 1 }, [`${O}/tax-library`]: library, [`${O}/tax-library/proof`]: { lines: ['t1'], journals: [] } });
    renderWithProviders(<BankFeedReview />);
    fireEvent.click(await screen.findByText(/^Categorized/));
    fireEvent.click((await screen.findAllByRole('button', { name: 'Tax rule for SAMPLE AIRWAYS' }))[0]);
    expect(await screen.findByText('Receipt attached')).toBeInTheDocument();
  });

  it('shows the rule on a journal line', async () => {
    const entry = { journalNumber: 'JE-1', journalDate: '2026-12-20', status: 'POSTED', lines: [{ id: 'l1', debit: 300, credit: 0, account }, { id: 'l2', debit: 0, credit: 300, account: { id: 'cash', accountNumber: '1010', name: 'Checking Account' } }] };
    serve({ [`${O}/journals/j1`]: entry, [`${O}/tax-library`]: library, [`${O}/tax-library/proof`]: { lines: [], journals: [] } });
    renderWithProviders(<JournalView id="j1" onClose={() => undefined} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Tax rule for Travel and Entertainment' }));
    expect(await screen.findByText('No receipt attached yet')).toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: /^Tax rule for/ })).toHaveLength(1);
  });
});

describe('Tax AI with the library', () => {
  it('links the sections it used, and never sends an amount', async () => {
    serve({
      [`${O}/tax-ai/status`]: { ircSections: 0, model: 'm', configured: true, library: true },
      [`${O}/tax-ai/analyze`]: { answer: 'Half is deductible [1].', citations: [{ section: '26 U.S.C. § 274(n)', title: 'Meals', url: 'https://law.example.com/274', asOf: '2026-12-17' }] },
    });
    renderWithProviders(<TaxAi />);
    await screen.findByText(/Your tax library/);
    fireEvent.click(screen.getByText('Analyze an expense'));
    fireEvent.change(screen.getByPlaceholderText('0.00'), { target: { value: '55' } });
    fireEvent.change(screen.getByPlaceholderText('Client dinner at Nobu'), { target: { value: 'Client dinner' } });
    fireEvent.click(screen.getByRole('button', { name: /Analyze deductibility/ }));
    expect(await screen.findByRole('link', { name: '26 U.S.C. § 274(n)' })).toHaveAttribute('href', 'https://law.example.com/274');
    expect(asked.find((a) => a.path.endsWith('/analyze'))!.body).toEqual({ description: 'Client dinner' });
    expect(screen.getByText(/No accountant has reviewed this/)).toBeInTheDocument();
  });

  it('warns when an answer names no section', async () => {
    serve({
      [`${O}/tax-ai/status`]: { ircSections: 0, model: 'm', configured: true, library: true },
      [`${O}/tax-ai/ask`]: { answer: 'Maybe.', citations: [], uncited: true },
    });
    renderWithProviders(<TaxAi />);
    fireEvent.change(await screen.findByPlaceholderText(/mileage and meals/), { target: { value: 'Is this fine?' } });
    fireEvent.click(screen.getByRole('button', { name: /^Ask$/ }));
    expect(await screen.findByText(/don't rely on it/)).toBeInTheDocument();
  });
});
