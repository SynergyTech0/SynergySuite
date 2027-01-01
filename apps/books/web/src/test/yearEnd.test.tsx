import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, renderWithProviders, screen, waitFor, within } from './utils';
import { YearEndReview } from '../pages/YearEndReview';
import { useAuth } from '../stores/authStore';
import type { Review, ReviewItem } from '../hooks/useYearEnd';

const user = { id: 'u1', email: 'a@example.com', firstName: 'A', lastName: 'B', role: 'ADMIN', organizationId: 'org1' };
const Y = '/organizations/org1/year-end';
const item = (over: Partial<ReviewItem>): ReviewItem => ({ id: 'bank:1', kind: 'bank', title: '2026-03-02 ACME HOSTING', cents: 1_999, suggestion: null, seal: 's1', ...over });
const review = (over: Partial<Review> = {}): Review => ({
  year: 2026,
  last: { at: '2027-01-02T09:20:00Z', posted: [{ id: 't9', label: '2026-12-30 ACME HOSTING', account: 'Hosting', cents: 1_999 }], attached: 2, prepared: ['Form 940'] },
  autoPost: true,
  reading: { on: true, waiting: 4, read: 11, failed: 1 },
  done: { lines: 90, of: 92, paychecks: 3, receipts: 11 },
  sections: [
    {
      key: 'bank',
      title: 'Bank lines',
      note: 'Nothing posts until you accept it.',
      items: [
        item({ suggestion: { label: 'Hosting', value: { accountId: 'a1' }, sure: 'high', why: 'From the vendor’s name' }, ask: { type: 'account' } }),
        item({ id: 'bank:2', title: '2026-03-03 BOLT DOMAINS', seal: 's2', suggestion: { label: 'Website', value: { accountId: 'a2' }, sure: 'high' }, ask: { type: 'account' } }),
        item({ id: 'bank:3', title: '2026-03-04 MYSTERY', seal: 's3', suggestion: { label: 'Travel', value: { accountId: 'a3' }, sure: 'medium' }, ask: { type: 'account' } }),
      ],
    },
    {
      key: 'receipts',
      title: 'Receipts with items to split',
      note: '',
      items: [
        item({
          id: 'receipt:4',
          kind: 'receipt',
          title: '2026-03-14 Sample Mart',
          seal: 's4',
          suggestion: { label: 'Split it this way', value: [], sure: 'high' },
          ask: { type: 'parts', parts: [{ label: 'Office Supplies', cents: 2_026, counts: 'Written off', accountId: 'a4', items: ['Printer paper'] }, { label: 'Owner’s Draws', cents: 4_480, counts: 'Your draw', accountId: 'a5', items: ['Dog food', 'Milk'] }] },
        }),
      ],
    },
    { key: 'questions', title: 'Questions only you can answer', note: '', items: [item({ id: 'answer:944:toldToFile', kind: 'answer', title: 'Did the IRS write to you?', cents: undefined, ask: { type: 'choice', options: [{ value: 'yes', label: 'Yes, I have the letter' }, { value: 'no', label: 'No letter' }] } })] },
  ],
  returns: [
    { form: '940', quarter: 0, title: 'Form 940, federal unemployment tax', due: '2027-02-01', state: 'ready', gaps: [], owedCents: 12_600, official: true },
    { form: '1120', quarter: 0, title: 'Form 1120, corporate income tax', due: '2027-04-15', state: 'waiting', gaps: ['Pick a return line for 6000 Rent.'], owedCents: null, official: false },
  ],
  ...over,
});

type Call = { path: string; method: string; body: any };
let calls: Call[];
function serve(routes: Record<string, unknown>) {
  calls = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const path = String(input).replace(/^\/api/, '');
      calls.push({ path, method: init?.method ?? 'GET', body: init?.body ? JSON.parse(String(init.body)) : undefined });
      return new Response(JSON.stringify(routes[path] ?? []), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }),
  );
}
const sent = (path: string) => calls.filter((c) => c.method !== 'GET' && c.path === path).map((c) => c.body);

beforeEach(() => useAuth.setState({ user, suiteDomain: null }));
afterEach(() => {
  vi.unstubAllGlobals();
  useAuth.setState({ user: null });
});

describe('review and submit', () => {
  it('keeps everyone but admins and accountants out', () => {
    serve({});
    useAuth.setState({ user: { ...user, role: 'USER' } });
    renderWithProviders(<YearEndReview />);
    expect(screen.getByText(/Only admins and accountants/)).toBeTruthy();
  });

  it('accepts everything Books is sure of with one press, each with the seal that was on screen', async () => {
    serve({ [`${Y}/2026`]: review(), [`${Y}/2026/accept`]: { accepted: 1, skipped: [{ id: 'bank:2', reason: 'It may already be in the ledger' }] } });
    renderWithProviders(<YearEndReview />);
    fireEvent.click(await screen.findByRole('button', { name: /Accept the 2 Books is sure of/ }));
    await waitFor(() => expect(sent(`${Y}/2026/accept`)).toEqual([{ items: [{ id: 'bank:1', seal: 's1' }, { id: 'bank:2', seal: 's2' }] }]));
    expect(await screen.findByText('It may already be in the ledger')).toBeTruthy();
    expect(screen.getByRole('status').textContent).toMatch(/Saved 1\. 1 item not saved/);
  });

  it('shows what each receipt item was and what counts, and can leave the line as it is', async () => {
    serve({ [`${Y}/2026`]: review(), [`${Y}/2026/accept`]: { accepted: 1, skipped: [] } });
    renderWithProviders(<YearEndReview />);
    const card = within(await screen.findByRole('region', { name: 'Receipts with items to split' }));
    expect(card.getByText('Dog food, Milk')).toBeTruthy();
    expect(card.getByText('Your draw')).toBeTruthy();
    expect(card.getByText('$44.80')).toBeTruthy();
    fireEvent.click(card.getByRole('button', { name: 'Leave it as it is' }));
    await waitFor(() => expect(sent(`${Y}/2026/accept`)).toEqual([{ items: [{ id: 'receipt:4', value: { keep: true } }] }]));
  });

  it('sends an answer picked from the choices', async () => {
    serve({ [`${Y}/2026`]: review(), [`${Y}/2026/accept`]: { accepted: 1, skipped: [] } });
    renderWithProviders(<YearEndReview />);
    fireEvent.click(await screen.findByRole('button', { name: 'Yes, I have the letter' }));
    await waitFor(() => expect(sent(`${Y}/2026/accept`)).toEqual([{ items: [{ id: 'answer:944:toldToFile', value: 'yes' }] }]));
  });

  it('keeps personal costs on a trip out of its business reason', async () => {
    const trip = item({ id: 'proof:a', kind: 'proof', title: 'Mar 10 to Mar 12: 2 costs', ask: { type: 'text', label: 'Business reason' }, lines: [{ id: 'a', label: 'Mar 10 HOTEL', cents: 20_000 }, { id: 'b', label: 'Mar 12 TOYS', cents: 900 }] });
    serve({ [`${Y}/2026`]: { ...review(), sections: [{ key: 'proof', title: 'Business reasons', items: [trip] }] }, [`${Y}/2026/accept`]: { accepted: 1, skipped: [] } });
    renderWithProviders(<YearEndReview />);
    fireEvent.click(await screen.findByLabelText('Mar 12 TOYS was for business'));
    fireEvent.change(screen.getByPlaceholderText('Business reason'), { target: { value: 'Client visit in Raleigh' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(sent(`${Y}/2026/accept`)).toEqual([{ items: [{ id: 'proof:a', value: { text: 'Client visit in Raleigh', personal: ['b'] } }] }]));
  });

  it('lists what Books posted by itself and takes one back', async () => {
    serve({ [`${Y}/2026`]: review(), '/organizations/org1/bank-transactions/undo': { undone: 1, skipped: [] } });
    renderWithProviders(<YearEndReview />);
    fireEvent.click(await screen.findByRole('button', { name: 'Take back' }));
    await waitFor(() => expect(sent('/organizations/org1/bank-transactions/undo')).toEqual([{ ids: ['t9'] }]));
  });

  it('shows each return with what is missing, what is owed and the filled form', async () => {
    serve({ [`${Y}/2026`]: review() });
    renderWithProviders(<YearEndReview />);
    fireEvent.click(await screen.findByRole('button', { name: /Returns/ }));
    expect(screen.getByText(/\$126\.00 still to pay/)).toBeTruthy();
    expect(screen.getByText('Pick a return line for 6000 Rent.')).toBeTruthy();
    expect(screen.getByRole('link', { name: /Open the filled form/ }).getAttribute('href')).toBe('/api/organizations/org1/efile/2026/official/940?quarter=0');
  });
});
