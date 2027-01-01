import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, renderWithProviders, screen, waitFor, within } from './utils';
import { TaxFilings } from '../pages/TaxFilings';
import { toCents } from '../components/filings/parts';
import { useAuth } from '../stores/authStore';

const user = { id: 'u1', email: 'a@example.com', firstName: 'A', lastName: 'B', role: 'ADMIN', organizationId: 'org1' };
const E = '/organizations/org1/efile';
const fig = (cents: number | null, sources: object[] = [], missing: string[] = []) => ({ cents, sources, missing });
const paid = { kind: 'bank-line', id: 't1', cents: 250_000, label: '2026-04-01 Zelle payment' };
const filing = (over: object) => ({ id: 'f1', form: '1099-NEC', year: 2026, quarter: 0, system: 'test', state: 'ready', contentHash: 'h1', gaps: [], approval: null, receipt: null, note: null, createdAt: '2027-01-05', ...over });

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
const sent = (method: string, path: string) => calls.find((c) => c.method === method && c.path === path);

const report = {
  dueDate: { nec: '2027-02-01', misc: '2027-03-31' },
  payees: [{ vendorId: 'v1', name: 'Ana Lee', result: 'form-needed', forms: [{ form: '1099-NEC', boxes: { 'NEC-1a': fig(250_000, [paid]) } }], questions: [], blockers: ['Ana Lee has no tax number on file. Ask for a W-9.'], reasons: [], leftOut: [] }],
  untied: [
    { merchant: 'SAM ROE', cents: 90_000, notByCard: 90_000, payments: [paid], answer: null },
    { merchant: 'OFFICE STORE', cents: 120_000, notByCard: 0, payments: [paid], answer: null },
  ],
  employees: [{ name: 'JO POE', cents: 410_000, payments: [paid, paid] }],
  bankLinesInReview: 3,
  gaps: [],
};
const payees = [{ vendorId: 'v1', name: 'Ana Lee', kind: 'individual', foreign: false, tin: '*****6789', firstName: 'Ana', lastName: 'Lee' }];
const contractors = { [`${E}/2026/1099`]: report, [`${E}/payees`]: payees, [`${E}/2026/filings`]: [] };

beforeEach(() => useAuth.setState({ user, suiteDomain: null }));
afterEach(() => {
  vi.unstubAllGlobals();
  useAuth.setState({ user: null });
});

describe('tax filings', () => {
  it('keeps everyone but admins and accountants out', () => {
    serve({});
    useAuth.setState({ user: { ...user, role: 'USER' } });
    renderWithProviders(<TaxFilings />);
    expect(screen.getByText(/Only admins and accountants/)).toBeTruthy();
    expect(calls).toEqual([]);
  });

  it('shows who gets a 1099, what is missing and the payments behind it', async () => {
    serve(contractors);
    renderWithProviders(<TaxFilings />);
    fireEvent.click(await screen.findByRole('button', { name: /\$2,500\.00, show entries/ }));
    expect(screen.getByText('2026-04-01 Zelle payment')).toBeTruthy();
    expect(screen.getByText(/Ask for a W-9/)).toBeTruthy();
    expect(screen.getByText(/3 bank payments from 2026 are still waiting/)).toBeTruthy();
    expect(screen.queryByText(/OFFICE STORE/)).toBeNull();
    expect(screen.getByText(/Left out as employee pay: 1 name, \$4,100\.00/)).toBeTruthy();
    expect(screen.getByText(/JO POE, \$4,100\.00 in 2 payments/)).toBeTruthy();
    expect(screen.queryByLabelText('Vendor for JO POE')).toBeNull();
    fireEvent.change(screen.getByLabelText('Vendor for SAM ROE'), { target: { value: 'v1' } });
    await waitFor(() => expect(sent('PUT', `${E}/merchants`)?.body).toEqual({ merchant: 'SAM ROE', vendorId: 'v1' }));
  });

  it('does not send a blank tax number over a saved one', async () => {
    serve(contractors);
    renderWithProviders(<TaxFilings />);
    fireEvent.click(await screen.findByRole('button', { name: 'W-9 details' }));
    const form = within(screen.getByRole('dialog'));
    expect((form.getByLabelText('Tax number') as HTMLInputElement).placeholder).toBe('*****6789');
    fireEvent.click(form.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(sent('PUT', `${E}/payees/v1`)).toBeTruthy());
    expect(sent('PUT', `${E}/payees/v1`)?.body).not.toHaveProperty('tin');
    expect(sent('PUT', `${E}/payees/v1`)?.body).toMatchObject({ kind: 'individual', foreign: false, firstName: 'Ana' });
  });

  it('asks a contractor outside the U.S. where they worked and for a W-8BEN', async () => {
    serve(contractors);
    renderWithProviders(<TaxFilings />);
    fireEvent.click(await screen.findByRole('button', { name: 'W-9 details' }));
    const form = within(screen.getByRole('dialog'));
    expect(form.queryByLabelText('Signed W-8BEN')).toBeNull();
    fireEvent.change(form.getByLabelText('In the U.S.?'), { target: { value: 'yes' } });
    fireEvent.change(form.getByLabelText('Where they did the work'), { target: { value: 'no' } });
    fireEvent.change(form.getByLabelText('Signed W-8BEN'), { target: { value: 'yes' } });
    fireEvent.click(form.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(sent('PUT', `${E}/payees/v1`)?.body).toMatchObject({ foreign: true, workedInUs: false, w8OnFile: true }));
  });

  it('approves the figures on screen with a typed name', async () => {
    serve({ ...contractors, [`${E}/2026/filings`]: [filing({})] });
    renderWithProviders(<TaxFilings />);
    const button = await screen.findByRole('button', { name: 'Approve' });
    expect((button as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(screen.getByLabelText(/Type your name/), { target: { value: 'A B' } });
    fireEvent.click(button);
    await waitFor(() => expect(sent('POST', `${E}/filings/f1/approve`)?.body).toEqual({ contentHash: 'h1', name: 'A B' }));
  });

  it('does not offer to send a practice run', async () => {
    serve({ ...contractors, [`${E}/2026/filings`]: [filing({ state: 'approved', approval: { name: 'A B', at: '2027-01-05' } })] });
    renderWithProviders(<TaxFilings />);
    expect(await screen.findByText(/do not upload it/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'I sent it' })).toBeNull();
  });

  it('only lets an admin approve', async () => {
    serve({ ...contractors, [`${E}/2026/filings`]: [filing({})] });
    useAuth.setState({ user: { ...user, role: 'ACCOUNTANT' } });
    renderWithProviders(<TaxFilings />);
    expect(await screen.findByText('An admin has to approve this.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Approve' })).toBeNull();
  });

  it('loads paychecks and asks about deposits', async () => {
    const form = { dueDate: '2026-04-30', lines: { '12': fig(101_200), '13': fig(null, [], ['The deposits made for this quarter.']) }, problems: [] };
    serve({
      [`${E}/2026/941?quarter=1`]: form,
      [`${E}/2026/940`]: { ...form, lines: {} },
      [`${E}/2026/answers?form=941&quarter=1`]: {},
      [`${E}/2026/answers?form=940`]: {},
      [`${E}/pay`]: { imported: 2, problems: [], unusedColumns: ['Net pay'] },
    });
    renderWithProviders(<TaxFilings />);
    fireEvent.click(screen.getByRole('button', { name: 'Payroll forms' }));
    expect(await screen.findByText(/Missing: The deposits made/)).toBeTruthy();
    fireEvent.change(screen.getByLabelText('Paycheck export'), { target: { files: [{ text: async () => 'a,b' }] } });
    expect(await screen.findByText('Loaded 2 paychecks.')).toBeTruthy();
    fireEvent.click(screen.getAllByRole('button', { name: 'There were none' })[0]);
    await waitFor(() => expect(sent('PUT', `${E}/2026/answers`)?.body).toEqual({ form: '941', quarter: 1, key: 'deposits', value: [] }));
  });

  it('maps an account to a line of the 1120', async () => {
    const totals = fig(null, [], ['Pick a return line for 4000 Sales.']);
    serve({
      [`${E}/2026/1120`]: { federal: { dueDate: '2027-04-15', lines: { '28': totals }, reconciliation: {}, balanceSheet: {}, problems: [], unmapped: [{ accountId: 'a1' }] }, northCarolina: { dueDate: '2027-04-15', incomeTax: totals, franchiseTax: totals, total: totals } },
      [`${E}/account-lines`]: [{ id: 'a1', number: '4000', name: 'Sales', type: 'REVENUE', line: null }],
      [`${E}/2026/answers?form=1120`]: {},
    });
    renderWithProviders(<TaxFilings />);
    fireEvent.click(screen.getByRole('button', { name: 'Corporate return' }));
    fireEvent.change(await screen.findByLabelText('Return line for 4000 Sales'), { target: { value: '1a' } });
    await waitFor(() => expect(sent('PUT', `${E}/account-lines`)?.body).toEqual({ accountId: 'a1', line: '1a' }));
  });
});

describe('amounts', () => {
  it('reads dollars into cents', () => {
    expect([toCents('$1,234.5'), toCents('-10'), toCents('1.234'), toCents('')]).toEqual([123_450, -1_000, null, null]);
  });

  it('asks for other states’ tax IDs and says who files there', async () => {
    const filer = { name: 'Sample Co', address: { line1: '1 Main St', city: 'Raleigh', state: 'NC', zip: '27601' }, contactName: 'Pat', contactPhone: '919-555-0100', contactEmail: 'pat@example.com', ein: '*****6789', ncWithholdingAccount: null, stateIds: { IL: '*****5678' } };
    const w2 = { employeeId: 'e1', boxes: { wages: fig(100_000) }, states: ['NC', 'NJ'].map((state) => ({ state, wages: fig(100_000), tax: fig(1_500) })), problems: [] };
    serve({ [`${E}/filer`]: { filer }, [`${E}/2026/w2`]: [w2], [`${E}/2026/workers`]: [], [`${E}/2026/filings`]: [], [`${E}/2026/941?quarter=1`]: { dueDate: '2026-04-30', lines: {}, problems: [] }, [`${E}/2026/940`]: { dueDate: '2027-02-01', lines: {}, problems: [] } });
    renderWithProviders(<TaxFilings />);
    fireEvent.click(screen.getByText('Payroll forms'));
    expect(await screen.findByText(/does not make the W-2 filing for NJ/)).toBeTruthy();
    expect(screen.getByText('Box 17, NJ income tax')).toBeTruthy();
    fireEvent.click(screen.getByText('Company details'));
    expect((await screen.findByLabelText('IL state tax ID') as HTMLInputElement).placeholder).toBe('*****5678');
    fireEvent.change(await screen.findByLabelText('NJ state tax ID'), { target: { value: '123456789000' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(sent('PUT', `${E}/filer`)?.body.stateIds).toEqual({ NJ: '123456789000' }));
  });

  it('asks what the North Carolina returns reported', async () => {
    const lines = { onW2s: fig(6_500), on1099s: fig(null, [], ['x']), withheld: fig(null, [], ['x']), reported: fig(null, [], ['x']), difference: fig(null, [], ['x']) };
    const empty = { dueDate: '2027-02-01', lines: {}, problems: [] };
    serve({ [`${E}/2026/nc3`]: { dueDate: '2027-01-31', lines, months: [fig(0), fig(0), fig(6_500)], problems: [] }, [`${E}/2026/941?quarter=1`]: empty, [`${E}/2026/940`]: empty });
    renderWithProviders(<TaxFilings />);
    fireEvent.click(screen.getByText('Payroll forms'));
    expect(await screen.findByText('Withheld in March')).toBeTruthy();
    fireEvent.change(screen.getByLabelText('Tax reported on NC-5 returns'), { target: { value: '65.00' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save Tax reported on NC-5 returns' }));
    await waitFor(() => expect(sent('PUT', `${E}/2026/answers`)?.body).toEqual({ form: 'NC-3', quarter: 0, key: 'reported', value: 6_500 }));
  });

  it('switches to the yearly 944 when the IRS says so', async () => {
    const empty = { dueDate: '2027-02-01', lines: {}, problems: [] };
    serve({ [`${E}/2026/941?quarter=1`]: empty, [`${E}/2026/940`]: empty, [`${E}/2026/nc3`]: { ...empty, months: [] }, [`${E}/2026/answers?form=944`]: { toldToFile: true }, [`${E}/2026/944`]: { ...empty, lines: { '9': fig(12_345) }, months: [0, 0, 12_345] } });
    renderWithProviders(<TaxFilings />);
    fireEvent.click(screen.getByText('Payroll forms'));
    expect(await screen.findByText('Form 944, once a year', { selector: 'h2' })).toBeTruthy();
    expect(await screen.findByText(/Tax for March/)).toBeTruthy();
    expect(screen.queryByText('Form 941, each quarter')).toBeNull();
    fireEvent.change(screen.getByLabelText('Federal payroll tax form'), { target: { value: '941' } });
    await waitFor(() => expect(sent('PUT', `${E}/2026/answers`)?.body).toEqual({ form: '944', quarter: 0, key: 'toldToFile', value: false }));
  });
});
