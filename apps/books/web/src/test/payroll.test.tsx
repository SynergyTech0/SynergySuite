import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Route, Routes } from 'react-router-dom';
import { fireEvent, renderWithProviders, screen, waitFor, within } from './utils';
import { nextPeriod } from '../components/payroll/RunsTab';
import { PayStub } from '../pages/PayStub';
import { Payroll } from '../pages/Payroll';
import { useAuth } from '../stores/authStore';

const user = { id: 'u1', email: 'a@example.com', firstName: 'A', lastName: 'B', role: 'ADMIN', organizationId: 'org1' };
const P = '/organizations/org1/payroll';
const totals = { grossCents: 200_000, deductionsCents: 0, taxesCents: 40_000, netCents: 160_000, employerTaxesCents: 16_000, employerBenefitsCents: 0, employees: 1 };
const run = { id: 'r1', number: 3, periodStart: '2027-01-01', periodEnd: '2027-01-14', payDate: '2027-01-19', offCycle: false, status: 'draft', totals, note: '', warnings: [], journalNumber: null, journalError: null };
const check = {
  id: 'c1',
  name: 'Ana Lee',
  email: 'ana@example.com',
  hours: { regular: 80, overtime: 0, pto: 0, holiday: 0, sick: 0, bonusCents: 0 },
  profile: { payType: 'hourly', paymentMethod: 'direct_deposit', accountLast4: '4321', title: 'Nurse', department: '' },
  result: {
    earnings: [{ code: 'regular', label: 'Regular', amountCents: 200_000, hours: 80, rateCents: 2_500 }],
    deductions: [],
    taxes: [{ code: 'fed', label: 'Federal income tax', amountCents: 40_000 }],
    grossCents: 200_000,
    deductionsCents: 0,
    taxesCents: 40_000,
    netCents: 160_000,
    taxYear: 2027,
    warnings: ['No state form on file'],
  },
};
const settings = {
  companyName: 'Example Co',
  frequency: 'biweekly',
  overtimeMultiplier: 1.5,
  sutaRatePercent: 0,
  sutaWageBaseCents: 0,
  accounts: { wagesExpense: '6000' },
  ach: { odfiRouting: '', odfiName: '', originId: '', companyId: '', companyName: '', balanced: false, offsetRouting: '', offsetType: 'checking', offsetLast4: '' },
};
const person = { id: 'p1', workerKey: 'w1', name: 'Ana Lee', email: 'ana@example.com', title: 'Nurse', active: true, inPayroll: true, hrId: 'e1', setup: null, deductions: [], bankLast4: '', bankType: 'checking' };

type Call = { path: string; method: string; body: any };
let calls: Call[];
function serve(routes: Record<string, unknown>) {
  calls = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const path = String(input).replace(/^\/api/, '');
      const method = init?.method ?? 'GET';
      calls.push({ path, method, body: init?.body ? JSON.parse(String(init.body)) : undefined });
      return new Response(JSON.stringify(routes[`${method} ${path}`] ?? routes[path] ?? []), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }),
  );
}
const sent = (method: string, path: string) => calls.find((c) => c.method === method && c.path === `${P}/${path}`);
const type = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });

beforeEach(() => {
  useAuth.setState({ user, suiteDomain: null });
  vi.stubGlobal('confirm', () => true);
});
afterEach(() => {
  vi.unstubAllGlobals();
  window.history.pushState({}, '', '/');
  useAuth.setState({ user: null });
});

describe('next pay period', () => {
  it('follows the last one on each schedule', () => {
    expect(nextPeriod('weekly', '2027-01-07', '2027-01-20')).toEqual({ start: '2027-01-08', end: '2027-01-14' });
    expect(nextPeriod('biweekly', '2027-01-14', '2027-01-20')).toEqual({ start: '2027-01-15', end: '2027-01-28' });
    expect(nextPeriod('semimonthly', '2027-01-31', '2027-02-10')).toEqual({ start: '2027-02-01', end: '2027-02-15' });
    expect(nextPeriod('semimonthly', '2027-02-15', '2027-02-20')).toEqual({ start: '2027-02-16', end: '2027-02-28' });
    expect(nextPeriod('monthly', undefined, '2027-12-20')).toEqual({ start: '2027-12-01', end: '2027-12-31' });
  });
});

describe('payroll', () => {
  it('keeps everyone but admins and accountants out', () => {
    serve({});
    useAuth.setState({ user: { ...user, role: 'USER' } });
    renderWithProviders(<Payroll />);
    expect(screen.getByText(/Only admins and accountants/)).toBeTruthy();
    expect(calls).toEqual([]);
  });

  it('starts a draft for the next pay period and opens it', async () => {
    serve({ [`${P}/runs`]: [{ ...run, id: 'r0', status: 'paid', journalNumber: 'JE-1' }], [`${P}/settings`]: settings, [`POST ${P}/runs`]: run, [`${P}/runs/r1`]: { run, checks: [check] } });
    renderWithProviders(<Payroll />);
    const button = await screen.findByRole('button', { name: 'New pay run' });
    fireEvent.click(button);
    fireEvent.click(screen.getByRole('button', { name: 'Start draft' }));
    await screen.findByText('Pay run 3');
    expect(sent('POST', 'runs')?.body).toEqual({ periodStart: '2027-01-15', periodEnd: '2027-01-28', payDate: '2027-02-02', note: '', offCycle: false });
    expect(screen.getByText('Ana Lee: No state form on file')).toBeTruthy();
  });

  it('saves changed hours and approves the run', async () => {
    serve({ [`${P}/runs`]: [run], [`${P}/settings`]: settings, [`${P}/runs/r1`]: { run, checks: [check] } });
    renderWithProviders(<Payroll />);
    fireEvent.click(await screen.findByText('3'));
    fireEvent.click(await screen.findByRole('button', { name: 'Hours' }));
    type('Overtime hours', '4');
    type('Bonus ($)', '100');
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(sent('PATCH', 'paychecks/c1')?.body).toMatchObject({ regular: '80', overtime: '4', bonus: '100' }));
    fireEvent.click(screen.getByRole('button', { name: 'Approve' }));
    await waitFor(() => expect(sent('POST', 'runs/r1/approve')).toBeTruthy());
  });

  it('lets an accountant prepare a run but not approve it', async () => {
    serve({ [`${P}/runs`]: [run], [`${P}/settings`]: settings, [`${P}/runs/r1`]: { run, checks: [check] } });
    useAuth.setState({ user: { ...user, role: 'ACCOUNTANT' } });
    renderWithProviders(<Payroll />);
    fireEvent.click(await screen.findByText('3'));
    await screen.findByText('An admin approves pay runs.');
    expect(screen.queryByRole('button', { name: 'Approve' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Hours' })).toBeTruthy();
  });

  it('will not download a deposit file while someone has no bank account', async () => {
    const approved = { ...run, status: 'approved' };
    serve({
      [`${P}/runs`]: [approved],
      [`${P}/settings`]: settings,
      [`${P}/runs/r1`]: { run: approved, checks: [check] },
      [`${P}/runs/r1/deposit`]: { runNumber: 3, payDate: '2027-01-19', lines: [{ personId: 'p1', name: 'Ana Lee', amountCents: 160_000, accountLast4: '', problem: 'No bank account' }], checks: 1, totalCents: 160_000, problems: ['Ana Lee has no bank account'] },
    });
    renderWithProviders(<Payroll />);
    fireEvent.click(await screen.findByText('3'));
    fireEvent.click(await screen.findByRole('button', { name: 'Direct deposit file' }));
    await screen.findByText('Ana Lee has no bank account');
    expect(screen.getByText(/1 paid by check is not in it/)).toBeTruthy();
    expect((screen.getByRole('button', { name: 'Download file' }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('saves pay, W-4 and bank details for a person', async () => {
    serve({ [`${P}/runs`]: [], [`${P}/settings`]: settings, [`${P}/people`]: [person] });
    renderWithProviders(<Payroll />);
    fireEvent.click(screen.getByRole('button', { name: 'People' }));
    const row = within(await screen.findByRole('region', { name: 'Ana Lee' }));
    fireEvent.click(row.getByRole('button', { name: 'Pay and W-4' }));
    type('Annual salary ($)', '52000');
    type('Filing status, step 1(c)', 'single');
    type('Work state', 'NC');
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(sent('PUT', 'people/p1/setup')?.body).toMatchObject({ payType: 'salary', annualSalary: '52000', filingStatus: 'single', workState: 'NC', inPayroll: true }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    fireEvent.click(row.getByRole('button', { name: 'Bank account' }));
    type('Routing number', '011000015');
    type('Account number', '12345678');
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(sent('PUT', 'people/p1/bank')?.body).toEqual({ routing: '011000015', account: '12345678', type: 'checking' }));
  });

  it('adds a deduction by amount or percent', async () => {
    serve({ [`${P}/runs`]: [], [`${P}/settings`]: settings, [`${P}/people`]: [person] });
    renderWithProviders(<Payroll />);
    fireEvent.click(screen.getByRole('button', { name: 'People' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Add deduction' }));
    type('Name', '401(k)');
    type('Kind', 'pretax_retirement');
    type('Each paycheck', 'percent');
    type('Percent', '5');
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(sent('POST', 'people/p1/deductions')?.body).toMatchObject({ name: '401(k)', kind: 'pretax_retirement', percent: '5' }));
    expect(sent('POST', 'people/p1/deductions')?.body.amount).toBeUndefined();
  });

  it('sends the offset account only when it is typed', async () => {
    serve({ [`${P}/runs`]: [], [`${P}/settings`]: settings });
    renderWithProviders(<Payroll />);
    fireEvent.click(screen.getByRole('button', { name: 'Settings' }));
    await screen.findByText('Direct deposit');
    type('State unemployment rate (%)', '1');
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(sent('PUT', 'settings')).toBeTruthy());
    const { body } = sent('PUT', 'settings')!;
    expect(body).toMatchObject({ frequency: 'biweekly', sutaRatePercent: '1', accounts: { wagesExpense: '6000' }, ach: { balanced: false } });
    expect('offsetAccount' in body.ach).toBe(false);
  });
});

describe('pay stub', () => {
  it('shows this paycheck and the year so far', async () => {
    serve({ [`${P}/paychecks/c1/stub`]: { companyName: 'Example Co', run: { ...run, status: 'paid' }, check, ytd: { grossCents: 600_000, netCents: 480_000, taxes: { fed: 120_000 }, deductions: {} } } });
    window.history.pushState({}, '', '/payroll/stubs/c1');
    renderWithProviders(
      <Routes>
        <Route path="/payroll/stubs/:id" element={<PayStub />} />
      </Routes>,
    );
    await screen.findByText('Example Co');
    expect(screen.getByText('Direct deposit to account ending 4321')).toBeTruthy();
    expect(screen.getByText('$4,800.00 this year')).toBeTruthy();
    expect(screen.queryByText(/preview/)).toBeNull();
  });
});
