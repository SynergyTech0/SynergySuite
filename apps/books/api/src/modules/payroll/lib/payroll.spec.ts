import { buildForm941 } from '../../efile/lib/form-941';
import { buildForm940 } from '../../efile/lib/form-940';
import { rulesFor } from '../../efile/lib/rules';
import { buildW2s } from '../../efile/lib/w2';
import { hrFeed } from '../hr-feed';
import { Payroll } from './payroll';
import { toStatement } from './statement';
import type { CheckInRun, CompanySettings, HrFeed, HrPerson, PayCheck, PayPerson, PayrollStore, PayRun, RunStatus } from './types';

const ORG = 'org';

class MemoryStore implements PayrollStore {
  company: { settings: CompanySettings | null; offsetSecret: string | null } = { settings: null, offsetSecret: null };
  persons: PayPerson[] = [];
  runList: PayRun[] = [];
  checkList: PayCheck[] = [];
  logged: { action: string; subject: string; fields?: string[] }[] = [];
  private n = 0;
  private lastRun = 0;
  private id = (): string => `id${++this.n}`;

  change<T>(_org: string, work: (s: PayrollStore) => Promise<T>): Promise<T> {
    return work(this);
  }
  async settings() {
    return this.company;
  }
  async saveSettings(_org: string, settings: CompanySettings, offsetSecret: string | null) {
    this.company = { settings, offsetSecret };
  }
  async nextRunNumber() {
    return ++this.lastRun;
  }
  async people() {
    return [...this.persons];
  }
  async savePerson(_org: string, p: Omit<PayPerson, 'id'> & { id?: string }) {
    const saved = { ...p, id: p.id ?? this.id() };
    this.persons = [...this.persons.filter((x) => x.id !== saved.id), saved];
    return saved;
  }
  async runs() {
    return [...this.runList].sort((a, b) => b.payDate.localeCompare(a.payDate) || b.number - a.number);
  }
  async run(_org: string, id: string) {
    return this.runList.find((r) => r.id === id) ?? null;
  }
  async addRun(_org: string, run: Omit<PayRun, 'id'>) {
    const saved = { ...run, id: this.id() };
    this.runList.push(saved);
    return saved;
  }
  async updateRun(_org: string, id: string, change: Partial<PayRun>) {
    this.runList = this.runList.map((r) => (r.id === id ? { ...r, ...change } : r));
  }
  async checks(_org: string, runId: string) {
    return this.checkList.filter((c) => c.runId === runId);
  }
  async check(_org: string, id: string) {
    return this.checkList.find((c) => c.id === id) ?? null;
  }
  async addChecks(_org: string, checks: Omit<PayCheck, 'id'>[]) {
    this.checkList.push(...checks.map((c) => ({ ...c, id: this.id() })));
  }
  async updateCheck(_org: string, id: string, change: Partial<PayCheck>) {
    this.checkList = this.checkList.map((c) => (c.id === id ? { ...c, ...change } : c));
  }
  async removeCheck(_org: string, id: string) {
    this.checkList = this.checkList.filter((c) => c.id !== id);
  }
  async checksInYear(_org: string, year: number, statuses: RunStatus[]): Promise<CheckInRun[]> {
    return this.checkList.flatMap((c) => {
      const r = this.runList.find((x) => x.id === c.runId) as PayRun;
      return statuses.includes(r.status) && r.payDate.startsWith(`${year}-`) ? [{ ...c, payDate: r.payDate, number: r.number, status: r.status }] : [];
    });
  }
  async log(_org: string, action: string, subject: string, _id: string, _by: string, fields?: string[]) {
    this.logged.push({ action, subject, fields });
  }
}

const staff = (over: Partial<HrPerson>): HrPerson => ({ id: '1', email: 'Ann@example.com', name: 'Ann Lee', title: 'Engineer', department: 'Dev', startDate: '2025-01-06', endDate: null, active: true, employmentType: 'full_time', ...over });
const salary = { payType: 'salary', annualSalary: '78000', filingStatus: 'single', workState: 'NC', paymentMethod: 'direct_deposit' };
const hourly = { payType: 'hourly', hourlyRate: '20', filingStatus: 'married', workState: 'NC', paymentMethod: 'check' };
const period = { periodStart: '2026-11-02', periodEnd: '2026-11-15', payDate: '2026-11-20' };

async function setUp(hr: Partial<HrFeed> = {}, post: () => Promise<string> = async () => 'JE-1') {
  const store = new MemoryStore();
  const entries: { reference: string; date: string; totals: PayRun['totals'] }[] = [];
  const payroll = new Payroll(
    store,
    { seal: (s) => `sealed:${Buffer.from(s).toString('hex')}`, open: (s) => Buffer.from(s.slice(7), 'hex').toString() },
    {
      people: async () => [staff({}), staff({ id: '2', email: 'bo@example.com', name: 'Bo Day', title: '' }), staff({ id: '3', email: 'con@example.com', name: 'Con Tractor', employmentType: 'contractor' }), staff({ id: '4', email: 'gone@example.com', name: 'Gone Already', active: false })],
      timeOff: async () => ({ holidays: ['2026-11-11'], timeOff: [{ email: 'bo@example.com', kind: 'vacation', startDate: '2026-11-05', endDate: '2026-11-06' }] }),
      ...hr,
    },
    {
      post: async (_org, e) => {
        entries.push(e as never);
        return post();
      },
    },
  );
  await payroll.refreshPeople(ORG, 'me');
  const [ann, bo] = ['ann@example.com', 'bo@example.com'].map((e) => store.persons.find((p) => p.email === e) as PayPerson);
  await payroll.saveSetup(ORG, ann.id, salary, 'me');
  await payroll.saveSetup(ORG, bo.id, hourly, 'me');
  return { store, payroll, entries, ann, bo };
}

describe('people', () => {
  it('come from HR once, without contractors or people who had already left, and keep their pay when HR is read again', async () => {
    const { store, payroll, ann } = await setUp();
    expect(store.persons.map((p) => p.name).sort()).toEqual(['Ann Lee', 'Bo Day']);
    const again = await payroll.refreshPeople(ORG, 'me');
    expect(again.added).toBe(0);
    expect(store.persons.find((p) => p.id === ann.id)?.setup?.annualSalaryCents).toBe(7_800_000);
  });

  it('can be added by hand, and two people with one name stay apart', async () => {
    const { payroll } = await setUp();
    const other = await payroll.addPerson(ORG, { name: 'Ann Lee', email: 'ann2@example.com' }, 'me');
    expect(other.workerKey).toBe('ann lee 2');
    await expect(payroll.addPerson(ORG, { name: 'X', email: 'ann@example.com' }, 'me')).rejects.toThrow('already here');
  });

  it('never show a bank account beyond its last four digits, and the log names fields only', async () => {
    const { store, payroll, ann } = await setUp();
    await expect(payroll.saveBank(ORG, ann.id, { routing: '021000022', account: '1', type: 'checking' }, 'me')).rejects.toThrow('routing');
    const saved = await payroll.saveBank(ORG, ann.id, { routing: '021000021', account: '000123456789', type: 'checking' }, 'me');
    expect(saved.bankLast4).toBe('6789');
    expect(JSON.stringify([saved, await payroll.people(ORG), store.logged])).not.toMatch(/000123456789|021000021|sealed/);
  });

  it('need a whole pay setup', async () => {
    const { payroll, ann } = await setUp();
    await expect(payroll.saveSetup(ORG, ann.id, { ...salary, annualSalary: '' }, 'me')).rejects.toThrow('annual salary');
    await expect(payroll.saveSetup(ORG, ann.id, { ...salary, workState: '' }, 'me')).rejects.toThrow('work state');
    await expect(payroll.saveSetup(ORG, ann.id, { ...salary, filingStatus: undefined }, 'me')).rejects.toThrow('Filing status');
  });
});

describe('pay runs', () => {
  it('start with time off, holidays and usual hours', async () => {
    const { payroll } = await setUp();
    const run = await payroll.createRun(ORG, period, 'me');
    const { checks } = await payroll.run(ORG, run.id);
    expect(checks.find((c) => c.name === 'Ann Lee')?.result.grossCents).toBe(300_000);
    expect(checks.find((c) => c.name === 'Bo Day')?.hours).toMatchObject({ regular: 56, pto: 16, holiday: 8 });
    expect(run.totals).toMatchObject({ employees: 2, grossCents: 460_000 });
    await expect(payroll.createRun(ORG, period, 'me')).rejects.toThrow('already covers');
  });

  it('say so when HR did not answer', async () => {
    const { payroll } = await setUp({ timeOff: () => Promise.reject(new Error('down')) });
    const run = await payroll.createRun(ORG, period, 'me');
    expect(run.warnings[0]).toMatch('HR did not answer');
  });

  it('go from draft to approved to paid, and post once', async () => {
    const { payroll, entries } = await setUp();
    const run = await payroll.createRun(ORG, period, 'me');
    await expect(payroll.pay(ORG, run.id, 'me')).rejects.toThrow('draft');
    await payroll.approve(ORG, run.id, 'me');
    const { checks } = await payroll.run(ORG, run.id);
    await expect(payroll.changeHours(ORG, checks[0].id, { bonus: 5 }, 'me')).rejects.toThrow('draft');
    await payroll.pay(ORG, run.id, 'me');
    await payroll.post(ORG, run.id, 'me');
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({ reference: 'PAYRUN-1', date: '2026-11-20' });
    expect((await payroll.run(ORG, run.id)).run).toMatchObject({ status: 'paid', journalNumber: 'JE-1' });
    await expect(payroll.void(ORG, run.id, 'me')).rejects.toThrow('paid');
  });

  it('stay paid when the ledger refuses, and can be posted again', async () => {
    let fail = true;
    const { payroll } = await setUp({}, async () => {
      if (fail) throw new Error('The period is closed');
      return 'JE-9';
    });
    const run = await payroll.createRun(ORG, period, 'me');
    await payroll.approve(ORG, run.id, 'me');
    await payroll.pay(ORG, run.id, 'me');
    expect((await payroll.run(ORG, run.id)).run).toMatchObject({ status: 'paid', journalNumber: null, journalError: 'The period is closed' });
    fail = false;
    await payroll.post(ORG, run.id, 'me');
    expect((await payroll.run(ORG, run.id)).run).toMatchObject({ journalNumber: 'JE-9', journalError: null });
  });

  it('are approved, reopened and voided in pay date order', async () => {
    const { payroll } = await setUp();
    const first = await payroll.createRun(ORG, period, 'me');
    const second = await payroll.createRun(ORG, { periodStart: '2026-11-16', periodEnd: '2026-11-29', payDate: '2026-12-04' }, 'me');
    await expect(payroll.approve(ORG, second.id, 'me')).rejects.toThrow('pay run 1 first');
    await payroll.approve(ORG, first.id, 'me');
    await payroll.approve(ORG, second.id, 'me');
    await expect(payroll.reopen(ORG, first.id, 'me')).rejects.toThrow('Pay run 2');
    await expect(payroll.void(ORG, first.id, 'me')).rejects.toThrow('Pay run 2');
    await expect(payroll.pay(ORG, second.id, 'me')).rejects.toThrow('pay run 1');
  });

  it('will not approve take-home pay below zero', async () => {
    const { payroll, bo } = await setUp();
    await payroll.addDeduction(ORG, bo.id, { name: 'Loan', kind: 'posttax', amount: '1600' }, 'me');
    const run = await payroll.createRun(ORG, period, 'me');
    await expect(payroll.approve(ORG, run.id, 'me')).rejects.toThrow('below zero for Bo Day');
  });

  it('carry a yearly deduction limit across runs, also after the deduction changes', async () => {
    const { payroll, ann } = await setUp();
    const { deductions } = await payroll.addDeduction(ORG, ann.id, { name: '401(k)', kind: 'pretax_retirement', amount: '600', annualLimit: '1000' }, 'me');
    const first = await payroll.createRun(ORG, period, 'me');
    await payroll.approve(ORG, first.id, 'me');
    await payroll.changeDeduction(ORG, ann.id, deductions[0].id, { name: '401(k) plan', kind: 'pretax_retirement', amount: '700', annualLimit: '1000' }, 'me');
    const second = await payroll.createRun(ORG, { periodStart: '2026-11-16', periodEnd: '2026-11-29', payDate: '2026-12-04' }, 'me');
    const check = (await payroll.run(ORG, second.id)).checks.find((c) => c.name === 'Ann Lee');
    expect(check?.result.deductions[0].amountCents).toBe(40_000);
  });

  it('take a bonus in an off-cycle run without the usual pay', async () => {
    const { payroll } = await setUp();
    const run = await payroll.createRun(ORG, { ...period, offCycle: true }, 'me');
    const { checks } = await payroll.run(ORG, run.id);
    const ann = checks.find((c) => c.name === 'Ann Lee') as PayCheck;
    await payroll.changeHours(ORG, ann.id, { bonus: '1,000.00' }, 'me');
    await payroll.removeCheck(ORG, checks.find((c) => c.name === 'Bo Day')?.id as string, 'me');
    expect((await payroll.run(ORG, run.id)).run.totals).toMatchObject({ employees: 1, grossCents: 100_000 });
  });
});

describe('direct deposit', () => {
  const bank = { ach: { odfiRouting: '021000021', odfiName: 'Example Bank', originId: '1123456789', companyId: '1123456789' }, companyName: 'Example Co' };

  it('names what is missing, then pays everyone on direct deposit', async () => {
    const { payroll, ann } = await setUp();
    const run = await payroll.createRun(ORG, period, 'me');
    expect((await payroll.deposit(ORG, run.id)).problems).toEqual(expect.arrayContaining([expect.stringContaining('routing number'), 'Approve the pay run first.', expect.stringContaining('Ann Lee')]));
    await payroll.approve(ORG, run.id, 'me');
    await payroll.saveSettings(ORG, bank, 'me');
    await payroll.saveBank(ORG, ann.id, { routing: '011000015', account: '123456789', type: 'savings' }, 'me');
    const preview = await payroll.deposit(ORG, run.id);
    expect(preview).toMatchObject({ problems: [], checks: 1 });
    const file = await payroll.depositFile(ORG, run.id, 'me');
    expect(file.name).toBe('payroll-1-2026-11-20.ach');
    expect(file.text).toContain('632011000015123456789');
    expect(file.text).toContain(String(preview.totalCents).padStart(10, '0'));
  });

  it('keeps the company account sealed', async () => {
    const { store, payroll } = await setUp();
    const saved = await payroll.saveSettings(ORG, { ach: { ...bank.ach, balanced: true, offsetRouting: '021000021', offsetAccount: '99887766' } }, 'me');
    expect(saved.ach.offsetLast4).toBe('7766');
    expect(JSON.stringify([saved, store.company.settings, store.logged])).not.toContain('99887766');
    expect((await payroll.saveSettings(ORG, { companyName: 'Example Co' }, 'me')).ach.offsetLast4).toBe('7766');
    expect(store.company.offsetSecret).toMatch(/^sealed/);
  });
});

describe('pay stubs', () => {
  it('belong to the person, once paid', async () => {
    const { payroll } = await setUp();
    const run = await payroll.createRun(ORG, period, 'me');
    await payroll.approve(ORG, run.id, 'me');
    const ann = (await payroll.run(ORG, run.id)).checks.find((c) => c.name === 'Ann Lee') as PayCheck;
    await expect(payroll.stub(ORG, ann.id, 'ann@example.com')).rejects.toThrow('not in Books');
    await payroll.pay(ORG, run.id, 'me');
    expect((await payroll.stub(ORG, ann.id, 'ANN@example.com')).ytd.grossCents).toBe(300_000);
    await expect(payroll.stub(ORG, ann.id, 'bo@example.com')).rejects.toThrow('not in Books');
    await expect(payroll.stub(ORG, ann.id, 'nobody@example.com')).rejects.toThrow('not in Books');
    expect(await payroll.ownStubs(ORG, 'ann@example.com', [2026])).toHaveLength(1);
    expect(await payroll.ownStubs(ORG, 'nobody@example.com', [2026])).toEqual([]);
  });
});

describe('tax forms from pay runs', () => {
  it('match what the runs withheld, with benefits left out of unemployment wages', async () => {
    const { store, payroll, ann } = await setUp();
    await payroll.addDeduction(ORG, ann.id, { name: 'Health', kind: 'pretax_benefit', amount: '100' }, 'me');
    await payroll.addDeduction(ORG, ann.id, { name: '401(k)', kind: 'pretax_retirement', percent: '5' }, 'me');
    const run = await payroll.createRun(ORG, period, 'me');
    await payroll.approve(ORG, run.id, 'me');
    await payroll.pay(ORG, run.id, 'me');
    const statements = (await store.checksInYear(ORG, 2026, ['paid'])).map(toStatement);
    const rules = rulesFor(2026);
    const { run: paid, checks } = await payroll.run(ORG, run.id);

    const w2 = buildW2s(statements, rules).find((w) => w.employeeId === 'ann lee');
    expect(w2?.problems).toEqual([]);
    expect(w2?.boxes.wages.cents).toBe(300_000 - 10_000 - 15_000);
    expect(w2?.boxes.socialSecurityWages.cents).toBe(290_000);
    expect(w2?.boxes.retirement401k.cents).toBe(15_000);
    expect(w2?.states[0]).toMatchObject({ state: 'NC', wages: { cents: 275_000 } });

    const f941 = buildForm941({ statements, deposits: [], lookbackTax: 0, priorQuarterTax: 0, activeOnThe12th: 2 }, 4, rules);
    const owed = checks.reduce((t, c) => t + [...c.result.taxes, ...c.result.employerTaxes].filter((l) => ['federal', 'social_security', 'medicare'].includes(l.code)).reduce((s, l) => s + l.amountCents, 0), 0);
    expect(Math.abs((f941.lines['12'].cents as number) - owed)).toBeLessThanOrEqual(1);
    expect(f941.problems).toEqual([]);

    const f940 = buildForm940({ statements, exempt: [], deposits: [], stateUnemployment: 'paid-in-full-on-time' }, rules);
    expect(f940.lines['4'].cents).toBe(10_000);
    expect(f940.lines['7'].cents).toBe(paid.totals.grossCents - 10_000);
  });
});

describe('the HR feed', () => {
  it('sends the shared token and explains failures', async () => {
    const calls: [string, RequestInit][] = [];
    const answer = (status: number) => (async (url: string, init: RequestInit) => (calls.push([url, init]), new Response('[]', { status }))) as unknown as typeof fetch;
    await hrFeed({ BOOKS_SVC_TOKEN: 't', HR_INTERNAL_URL: 'http://hr:1/' } as never, answer(200)).people();
    expect(calls[0][0]).toBe('http://hr:1/api/svc/payroll/people');
    expect(calls[0][1].headers).toEqual({ Authorization: 'Bearer t' });
    await expect(hrFeed({ BOOKS_SVC_TOKEN: 't' } as never, answer(401)).people()).rejects.toThrow('refused');
    await expect(hrFeed({} as never, answer(200)).people()).rejects.toThrow('BOOKS_SVC_TOKEN');
  });
});
