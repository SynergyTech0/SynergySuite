import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, renderWithProviders, screen, waitFor } from './utils';
import { Receipts } from '../pages/Receipts';
import { useAuth } from '../stores/authStore';
import type { InboxReceipt } from '../hooks/useReceipts';

const user = { id: 'u1', email: 'a@example.com', firstName: 'A', lastName: 'B', role: 'ADMIN', organizationId: 'org1' };
const O = '/organizations/org1';
const receipt = (over: Partial<InboxReceipt>): InboxReceipt => ({
  id: 'r1',
  status: 'NEW',
  kind: 'RECEIPT',
  owner: 'UNSURE',
  vendor: 'Acme Hosting',
  sender: 'billing@acme.example',
  subject: 'Your receipt',
  docNumber: '1234-5678',
  docDate: '2026-12-10T00:00:00.000Z',
  amount: '19.9900',
  currency: 'USD',
  paidWith: 'Visa ending 1234',
  note: null,
  files: [{ id: 'f1', fileName: 'receipt.pdf', mimeType: 'application/pdf', fileSize: 10 }],
  bankTransaction: null,
  suggestion: null,
  ...over,
});
const suggestion = {
  bankTransactionId: 'line1',
  sure: 'high' as const,
  why: 'vendor' as const,
  date: '2026-12-11T00:00:00.000Z',
  description: 'PURCHASE 1210 ACME HOSTING',
  amount: '19.9900',
};
const counts = { NEW: 2, ATTACHED: 0, EXPENSED: 0, DISMISSED: 0 };

type Call = { path: string; method: string; body: unknown };
let calls: Call[];

function serve(routes: Record<string, unknown>) {
  calls = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input).replace(/^\/api/, '');
      const path = url.split('?')[0];
      calls.push({ path, method: init?.method ?? 'GET', body: init?.body ? JSON.parse(String(init.body)) : undefined });
      return new Response(JSON.stringify(routes[url] ?? routes[path] ?? { items: [], total: 0 }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }),
  );
}
const sent = (method: string, path: string) => calls.find((c) => c.method === method && c.path === path);

beforeEach(() => useAuth.setState({ user, suiteDomain: null }));
afterEach(() => {
  vi.unstubAllGlobals();
  useAuth.setState({ user: null });
});

describe('Receipts', () => {
  it('attaches only the sure matches in one go', async () => {
    serve({
      [`${O}/receipts?status=NEW`]: {
        items: [
          receipt({ suggestion }),
          receipt({ id: 'r2', vendor: 'Paper Shop', suggestion: { ...suggestion, bankTransactionId: 'line2', sure: 'medium', why: 'amount' } }),
        ],
        counts,
        mailbox: null,
      },
      [`${O}/receipts/attach`]: { attached: 1, skipped: [] },
    });
    renderWithProviders(<Receipts />);
    fireEvent.click(await screen.findByText('Attach 1 sure match'));
    await waitFor(() => expect(sent('POST', `${O}/receipts/attach`)?.body).toEqual({ pairs: [{ receiptId: 'r1', bankTransactionId: 'line1' }] }));
    expect(await screen.findByText(/Attached 1\./)).toBeInTheDocument();
    expect(screen.queryByText(/^Check /)).not.toBeInTheDocument();
  });

  it('turns a receipt with no bank line into an expense', async () => {
    serve({
      [`${O}/receipts?status=NEW`]: { items: [receipt({})], counts, mailbox: 'receipts@company.example' },
      [`${O}/accounts`]: [{ id: 'soft', accountNumber: '6410', name: 'Software', accountType: 'EXPENSE', normalBalance: 'DEBIT' }],
    });
    renderWithProviders(<Receipts />);
    expect(await screen.findByText('Check receipts@company.example')).toBeInTheDocument();
    fireEvent.click(await screen.findByText('Make expense'));
    await screen.findByText('6410 Software');
    fireEvent.change(screen.getByLabelText('Expense account'), { target: { value: 'soft' } });
    fireEvent.click(screen.getByText('Submit expense'));
    await waitFor(() => expect(sent('POST', `${O}/receipts/r1/expense`)?.body).toEqual({ accountId: 'soft', reimbursable: true }));
  });

  it('says when an amount was not read and offers no expense for it', async () => {
    serve({ [`${O}/receipts?status=NEW`]: { items: [receipt({ amount: null })], counts, mailbox: null } });
    renderWithProviders(<Receipts />);
    expect(await screen.findByText('Not read')).toBeInTheDocument();
    expect(screen.queryByText('Make expense')).not.toBeInTheDocument();
    fireEvent.click(screen.getByLabelText('Edit Acme Hosting'));
    fireEvent.change(screen.getByLabelText('Amount'), { target: { value: '12.5' } });
    fireEvent.click(screen.getByText('Save'));
    await waitFor(() => expect(sent('PUT', `${O}/receipts/r1`)?.body).toEqual({ vendor: 'Acme Hosting', date: '2026-12-10', amount: 12.5 }));
  });

  it('lists payments with no receipt', async () => {
    serve({
      [`${O}/receipts?status=NEW`]: { items: [], counts, mailbox: null },
      [`${O}/receipts/missing`]: {
        items: [{ id: 'l1', transactionDate: '2026-12-10T00:00:00.000Z', description: 'Zelle payment to Ana', amount: '45', why: 'person', categoryAccount: null }],
        total: 1,
      },
    });
    renderWithProviders(<Receipts />);
    fireEvent.click(await screen.findByText('No receipt'));
    expect(await screen.findByText('Zelle payment to Ana')).toBeInTheDocument();
    expect(screen.getByText('Paid to a person: add what it was for')).toBeInTheDocument();
  });

  it('says where new receipts come from and when that last ran', async () => {
    const feed = (checkedAt: string) => ({ [`${O}/receipts`]: { items: [], counts, mailbox: null, feed: { mailbox: 'books@acme.example', checkedAt } } });
    serve(feed(new Date().toISOString()));
    renderWithProviders(<Receipts />);
    expect((await screen.findByText(/New receipts come from books@acme.example/)).className).toContain('text-gray-500');
    serve(feed('2026-01-01T00:00:00Z'));
    renderWithProviders(<Receipts />);
    await waitFor(() => expect(screen.getAllByText(/Last checked/).some((e) => e.className.includes('text-amber-700'))).toBe(true));
  });
});
