import { randomUUID } from 'node:crypto';
import { addToYtd, computePaycheck, EMPTY_YTD, standardHours, type CompanyRules, type Hours, type PayFrequency, type YearToDate } from './calc';
import { addDays, businessDays, businessDaysWithin, isDay } from './days';
import { DEFAULT_ACCOUNTS, runTotals, type PayrollAccounts } from './journal';
import { buildAchFile, validAccount, validRouting, type AchCompany, type AchEntry } from './nacha';
import { cents, num, oneOf, PayrollError, text, type Input } from './parse';
import { checkProfile, fromHr, readBank, readDeduction, readSetup, toCalc, workerKeyFor } from './people';
import type { AchSettings, CheckInRun, CompanySettings, HrFeed, HrTimeOff, Ledger, PayCheck, PayPerson, PayrollStore, PayRun, PaySetup, RunStatus } from './types';

interface SecretBox {
  seal(plain: string): string;
  open(sealed: string): string;
}

const FREQUENCIES: readonly PayFrequency[] = ['weekly', 'biweekly', 'semimonthly', 'monthly'];
const EMPTY_ACH: AchSettings = { odfiRouting: '', odfiName: '', originId: '', companyId: '', companyName: '', balanced: false, offsetRouting: '', offsetType: 'checking', offsetLast4: '' };
const DEFAULTS: CompanySettings = { companyName: '', frequency: 'biweekly', overtimeMultiplier: 1.5, sutaRatePercent: 0, sutaWageBaseCents: 0, accounts: DEFAULT_ACCOUNTS, ach: EMPTY_ACH };
const HOURS_PER_DAY = 8;
const NO_HOURS: Hours = { regular: 0, overtime: 0, pto: 0, holiday: 0, sick: 0, bonusCents: 0, salaryFraction: 0 };
const yearOf = (date: string): number => Number(date.slice(0, 4));
const names = (list: { name: string }[]): string => list.map((p) => p.name).join(', ');
const before = (a: { payDate: string; number: number }, b: { payDate: string; number: number }): boolean => a.payDate < b.payDate || (a.payDate === b.payDate && a.number < b.number);

export type PersonView = Omit<PayPerson, 'bankSecret'>;

export interface StubView {
  companyName: string;
  run: Pick<PayRun, 'number' | 'periodStart' | 'periodEnd' | 'payDate' | 'status'>;
  check: PayCheck;
  ytd: { grossCents: number; netCents: number; taxes: Record<string, number>; deductions: Record<string, number> };
}

export interface DepositView {
  runNumber: number;
  payDate: string;
  lines: { personId: string; name: string; amountCents: number; accountLast4: string; problem: string }[];
  checks: number;
  totalCents: number;
  problems: string[];
}

const view = ({ bankSecret: _sealed, ...p }: PayPerson): PersonView => ({ ...p, deductions: p.deductions.filter((d) => d.active) });

export class Payroll {
  constructor(
    private readonly store: PayrollStore,
    private readonly box: SecretBox,
    private readonly hr: HrFeed,
    private readonly ledger: Ledger,
  ) {}

  async settings(org: string): Promise<CompanySettings> {
    const { settings } = await this.store.settings(org);
    return { ...DEFAULTS, ...settings, accounts: { ...DEFAULT_ACCOUNTS, ...settings?.accounts }, ach: { ...EMPTY_ACH, ...settings?.ach } };
  }

  async saveSettings(org: string, b: Input, by: string): Promise<CompanySettings> {
    const now = await this.settings(org);
    const { offsetSecret } = await this.store.settings(org);
    const given = (b.accounts ?? {}) as Record<string, unknown>;
    const accounts = Object.fromEntries(
      Object.entries(now.accounts).map(([k, v]) => {
        const n = given[k] === undefined ? v : text(given[k], 21);
        if (!/^[A-Za-z0-9.-]{1,20}$/.test(n)) throw new PayrollError('Account numbers are letters, digits, dots and dashes.');
        return [k, n];
      }),
    ) as unknown as PayrollAccounts;
    const { ach, secret } = this.readAch((b.ach ?? {}) as Input, now.ach, offsetSecret);
    const next: CompanySettings = {
      companyName: 'companyName' in b ? text(b.companyName) : now.companyName,
      frequency: 'frequency' in b ? oneOf(b.frequency, FREQUENCIES, 'Pay schedule') : now.frequency,
      overtimeMultiplier: 'overtimeMultiplier' in b ? num(b.overtimeMultiplier, 'Overtime rate', { min: 1, max: 3, fallback: 1.5 }) : now.overtimeMultiplier,
      sutaRatePercent: 'sutaRatePercent' in b ? num(b.sutaRatePercent, 'State unemployment rate', { max: 20 }) : now.sutaRatePercent,
      sutaWageBaseCents: 'sutaWageBase' in b ? cents(b.sutaWageBase, 'State unemployment wage base') : now.sutaWageBaseCents,
      accounts,
      ach,
    };
    await this.store.saveSettings(org, next, secret, by);
    await this.store.log(org, 'UPDATE', 'PayrollSettings', org, by, Object.keys(b));
    return next;
  }

  private readAch(b: Input, now: AchSettings, secret: string | null): { ach: AchSettings; secret: string | null } {
    const t = (k: keyof AchSettings, max: number): string => (k in b ? text(b[k], max) : String(now[k]));
    const ach: AchSettings = {
      odfiRouting: t('odfiRouting', 9),
      odfiName: t('odfiName', 23),
      originId: t('originId', 10),
      companyId: t('companyId', 10),
      companyName: t('companyName', 16),
      balanced: 'balanced' in b ? b.balanced === true : now.balanced,
      offsetRouting: t('offsetRouting', 9),
      offsetType: 'offsetType' in b ? oneOf(b.offsetType, ['checking', 'savings'], 'Account type') : now.offsetType,
      offsetLast4: now.offsetLast4,
    };
    if (ach.odfiRouting && !validRouting(ach.odfiRouting)) throw new PayrollError('Your bank’s routing number is not valid.');
    if (ach.offsetRouting && !validRouting(ach.offsetRouting)) throw new PayrollError('The company account’s routing number is not valid.');
    for (const id of [ach.originId, ach.companyId]) if (id && !/^[0-9A-Za-z ]{1,10}$/.test(id)) throw new PayrollError('The IDs from your bank are up to 10 letters or digits.');
    const account = text(b.offsetAccount, 40).replace(/\s/g, '');
    if (!account) return { ach, secret };
    if (!validAccount(account)) throw new PayrollError('The company account number has up to 17 letters or digits.');
    return { ach: { ...ach, offsetLast4: account.slice(-4) }, secret: this.box.seal(account) };
  }

  async people(org: string): Promise<PersonView[]> {
    return (await this.store.people(org)).map(view);
  }

  async refreshPeople(org: string, by: string): Promise<{ people: PersonView[]; added: number }> {
    const staff = (await this.hr.people()).filter((h) => h.employmentType !== 'contractor');
    const added = await this.store.change(org, async (store) => {
      const known = await store.people(org);
      const taken = new Set(known.map((p) => p.workerKey));
      let count = 0;
      for (const h of staff) {
        const match = known.find((p) => p.hrId === h.id) ?? known.find((p) => !p.hrId && p.email === h.email.toLowerCase());
        if (!match && !h.active) continue;
        const saved = await store.savePerson(org, fromHr(h, match, taken), by);
        taken.add(saved.workerKey);
        if (!match) count++;
      }
      return count;
    });
    return { people: await this.people(org), added };
  }

  async addPerson(org: string, b: Input, by: string): Promise<PersonView> {
    const name = text(b.name, 120);
    const email = text(b.email).toLowerCase();
    if (!name) throw new PayrollError('Enter the person’s name.');
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new PayrollError('Enter the person’s email, so they can open their own pay stubs.');
    return this.store.change(org, async (store) => {
      const known = await store.people(org);
      if (known.some((p) => p.email === email)) throw new PayrollError('Someone with that email is already here.', 409);
      const startDate = text(b.startDate) || null;
      if (startDate && !isDay(startDate)) throw new PayrollError('The start date is not a date.');
      const saved = await store.savePerson(
        org,
        { workerKey: workerKeyFor(name, new Set(known.map((p) => p.workerKey))), hrId: null, email, name, title: text(b.title), department: '', startDate, endDate: null, active: true, inPayroll: false, setup: null, deductions: [], bankLast4: '', bankType: 'checking', bankSecret: null },
        by,
      );
      await store.log(org, 'CREATE', 'PayrollPerson', saved.id, by);
      return view(saved);
    });
  }

  private async editPerson(org: string, id: string, by: string, fields: string[], edit: (p: PayPerson) => PayPerson): Promise<PersonView> {
    return this.store.change(org, async (store) => {
      const person = (await store.people(org)).find((p) => p.id === id);
      if (!person) throw new PayrollError('That person is not in payroll.', 404);
      const saved = await store.savePerson(org, edit(person), by);
      await store.log(org, 'UPDATE', 'PayrollPerson', id, by, fields);
      return view(saved);
    });
  }

  saveSetup(org: string, id: string, b: Input, by: string): Promise<PersonView> {
    return this.editPerson(org, id, by, Object.keys(b), (p) => ({ ...p, inPayroll: b.inPayroll !== false, setup: b.inPayroll === false && b.payType === undefined ? p.setup : readSetup(b) }));
  }

  async saveBank(org: string, id: string, b: Input, by: string): Promise<PersonView> {
    const { routing, account, type } = readBank(b);
    return this.editPerson(org, id, by, ['bankAccount'], (p) => ({ ...p, bankLast4: account.slice(-4), bankType: type, bankSecret: this.box.seal(JSON.stringify({ routing, account })) }));
  }

  async addDeduction(org: string, id: string, b: Input, by: string): Promise<PersonView> {
    const d = readDeduction(b, randomUUID());
    return this.editPerson(org, id, by, [`deduction ${d.name}`], (p) => ({ ...p, deductions: [...p.deductions, d] }));
  }

  changeDeduction(org: string, id: string, deductionId: string, b: Input | null, by: string): Promise<PersonView> {
    return this.editPerson(org, id, by, ['deductions'], (p) => {
      const old = p.deductions.find((d) => d.id === deductionId && d.active);
      if (!old) throw new PayrollError('That deduction is not there any more.', 404);
      const next = b ? readDeduction(b, deductionId) : { ...old, active: false };
      return { ...p, deductions: p.deductions.map((d) => (d.id === deductionId ? next : d)) };
    });
  }

  runs(org: string): Promise<PayRun[]> {
    return this.store.runs(org);
  }

  private async need(store: PayrollStore, org: string, id: string): Promise<PayRun> {
    const run = await store.run(org, id);
    if (!run) throw new PayrollError('That pay run is not in Books.', 404);
    return run;
  }

  async run(org: string, id: string): Promise<{ run: PayRun; checks: PayCheck[] }> {
    const run = await this.need(this.store, org, id);
    return { run, checks: await this.store.checks(org, id) };
  }

  private rules(s: CompanySettings, frequency: PayFrequency): CompanyRules {
    return { frequency, overtimeMultiplier: s.overtimeMultiplier, sutaRatePercent: s.sutaRatePercent, sutaWageBaseCents: s.sutaWageBaseCents };
  }

  private async paidBefore(store: PayrollStore, org: string, run: { payDate: string; number: number }): Promise<Map<string, YearToDate>> {
    const earlier = (await store.checksInYear(org, yearOf(run.payDate), ['approved', 'paid'])).filter((c) => before(c, run));
    const totals = new Map<string, YearToDate>();
    for (const c of earlier) totals.set(c.personId, addToYtd(totals.get(c.personId) ?? EMPTY_YTD, c.result));
    return totals;
  }

  private startingHours(p: PayPerson, setup: PaySetup, period: { start: string; end: string }, frequency: PayFrequency, holidays: string[], timeOff: HrTimeOff[]): Hours {
    const off = timeOff.filter((t) => t.email.toLowerCase() === p.email);
    const hoursOff = (kinds: string[]): number =>
      off.filter((t) => kinds.includes(t.kind)).reduce((sum, t) => sum + businessDaysWithin(t.startDate, t.endDate, period.start, period.end, holidays), 0) * HOURS_PER_DAY;
    const from = p.startDate && p.startDate > period.start ? p.startDate : period.start;
    const to = p.endDate && p.endDate < period.end ? p.endDate : period.end;
    const all = businessDays(period.start, period.end);
    const share = all && from <= to ? businessDays(from, to) / all : 0;
    const pto = hoursOff(['vacation', 'personal']);
    const sick = hoursOff(['sick']);
    const holiday = holidays.filter((d) => d >= from && d <= to).length * HOURS_PER_DAY;
    const usual = Math.round(standardHours(frequency) * share * 100) / 100;
    const base = { overtime: 0, pto, holiday, sick, bonusCents: 0 };
    if (setup.payType === 'salary') return { ...base, regular: usual, salaryFraction: Math.round(share * 10000) / 10000 };
    return { ...base, regular: Math.max(0, Math.round((usual - pto - sick - holiday - hoursOff(['other'])) * 100) / 100) };
  }

  async createRun(org: string, b: Input, by: string): Promise<PayRun> {
    const [start, end, payDate] = [b.periodStart, b.periodEnd, b.payDate].map((d) => text(d, 10));
    if (!isDay(start) || !isDay(end) || start > end) throw new PayrollError('Pick a pay period that starts on or before the day it ends.');
    if (!isDay(payDate)) throw new PayrollError('Pick the pay date.');
    if (end > addDays(start, 31)) throw new PayrollError('A pay period is at most a month.');
    const offCycle = b.offCycle === true;
    const s = await this.settings(org);
    const warnings: string[] = [];
    let away: { holidays: string[]; timeOff: HrTimeOff[] } = { holidays: [], timeOff: [] };
    if (!offCycle) {
      try {
        away = await this.hr.timeOff(start, end);
      } catch {
        warnings.push('HR did not answer, so time off and holidays are not in this run. Check everyone’s hours.');
      }
    }
    return this.store.change(org, async (store) => {
      const people = (await store.people(org)).filter((p) => p.inPayroll && p.setup && (p.active || p.endDate) && (!p.startDate || p.startDate <= end) && (!p.endDate || p.endDate >= start));
      if (!people.length) throw new PayrollError('Nobody is set up to be paid in this period. Fill in someone’s pay first.');
      const clash = offCycle ? undefined : (await store.runs(org)).find((r) => r.status !== 'void' && !r.offCycle && r.periodStart <= end && r.periodEnd >= start);
      if (clash) throw new PayrollError(`Pay run ${clash.number} already covers some of these dates. Use an off-cycle run for bonuses or corrections.`, 409);
      const number = await store.nextRunNumber(org);
      const paid = await this.paidBefore(store, org, { payDate, number });
      const drafts = people.map((p): Omit<PayCheck, 'id' | 'runId'> => {
        const setup = p.setup as PaySetup;
        const hours = offCycle ? NO_HOURS : this.startingHours(p, setup, { start, end }, s.frequency, away.holidays, away.timeOff);
        return {
          personId: p.id,
          workerKey: p.workerKey,
          name: p.name,
          email: p.email,
          hours,
          profile: checkProfile(p, setup),
          result: computePaycheck(toCalc(setup, p.deductions), hours, this.rules(s, s.frequency), paid.get(p.id) ?? EMPTY_YTD, payDate),
        };
      });
      const run = await store.addRun(org, {
        number,
        periodStart: start,
        periodEnd: end,
        payDate,
        frequency: s.frequency,
        offCycle,
        status: 'draft',
        totals: { ...runTotals(drafts.map((d) => d.result)), employees: drafts.length },
        note: text(b.note, 500),
        warnings,
        createdBy: by,
        approvedBy: null,
        approvedAt: null,
        paidBy: null,
        paidAt: null,
        journalNumber: null,
        journalError: null,
      });
      await store.addChecks(org, drafts.map((d) => ({ ...d, runId: run.id })));
      await store.log(org, 'CREATE', 'PayRun', run.id, by);
      return run;
    });
  }

  private async draft(store: PayrollStore, org: string, id: string): Promise<PayRun> {
    const run = await this.need(store, org, id);
    if (run.status !== 'draft') throw new PayrollError('Only a draft pay run can be changed. Send it back to draft first.', 409);
    return run;
  }

  private async retotal(store: PayrollStore, org: string, runId: string): Promise<void> {
    const checks = await store.checks(org, runId);
    await store.updateRun(org, runId, { totals: { ...runTotals(checks.map((c) => c.result)), employees: checks.length } });
  }

  private async recompute(store: PayrollStore, org: string, run: PayRun, only?: { id: string; hours: Hours }): Promise<void> {
    const s = await this.settings(org);
    const [people, checks, paid] = [await store.people(org), await store.checks(org, run.id), await this.paidBefore(store, org, run)];
    for (const c of checks.filter((x) => !only || x.id === only.id)) {
      const p = people.find((x) => x.id === c.personId);
      if (!p?.setup) throw new PayrollError(`${c.name} has no pay details any more. Fill them in or take them out of this run.`);
      const hours = only?.hours ?? c.hours;
      await store.updateCheck(org, c.id, {
        hours,
        profile: checkProfile(p, p.setup),
        result: computePaycheck(toCalc(p.setup, p.deductions), hours, this.rules(s, run.frequency), paid.get(c.personId) ?? EMPTY_YTD, run.payDate),
      });
    }
    await this.retotal(store, org, run.id);
  }

  recalculate(org: string, id: string, by: string): Promise<void> {
    return this.store.change(org, async (store) => {
      await this.recompute(store, org, await this.draft(store, org, id));
      await store.log(org, 'UPDATE', 'PayRun', id, by, ['recalculated']);
    });
  }

  changeHours(org: string, checkId: string, b: Input, by: string): Promise<void> {
    return this.store.change(org, async (store) => {
      const c = await store.check(org, checkId);
      if (!c) throw new PayrollError('That paycheck is not in Books.', 404);
      const run = await this.draft(store, org, c.runId);
      const h = (k: 'regular' | 'overtime' | 'pto' | 'holiday' | 'sick', name: string): number => (k in b ? num(b[k], name, { max: 1000 }) : c.hours[k]);
      const hours: Hours = {
        regular: h('regular', 'Regular hours'),
        overtime: h('overtime', 'Overtime hours'),
        pto: h('pto', 'Time off hours'),
        holiday: h('holiday', 'Holiday hours'),
        sick: h('sick', 'Sick hours'),
        bonusCents: 'bonus' in b ? cents(b.bonus, 'Bonus') : c.hours.bonusCents,
        ...('salaryFraction' in b ? { salaryFraction: num(b.salaryFraction, 'Share of the salary', { max: 1 }) } : c.hours.salaryFraction === undefined ? {} : { salaryFraction: c.hours.salaryFraction }),
      };
      await this.recompute(store, org, run, { id: checkId, hours });
      await store.log(org, 'UPDATE', 'PayRun', run.id, by, Object.keys(b));
    });
  }

  removeCheck(org: string, checkId: string, by: string): Promise<void> {
    return this.store.change(org, async (store) => {
      const c = await store.check(org, checkId);
      if (!c) throw new PayrollError('That paycheck is not in Books.', 404);
      const run = await this.draft(store, org, c.runId);
      await store.removeCheck(org, checkId);
      await this.retotal(store, org, run.id);
      await store.log(org, 'DELETE', 'PayRunCheck', checkId, by);
    });
  }

  private refuseFrom(run: PayRun, from: RunStatus[], to: string): void {
    if (!from.includes(run.status)) throw new PayrollError(`Pay run ${run.number} is ${run.status}, so it can’t be ${to}.`, 409);
  }

  approve(org: string, id: string, by: string, at = new Date()): Promise<void> {
    return this.store.change(org, async (store) => {
      const run = await this.need(store, org, id);
      this.refuseFrom(run, ['draft'], 'approved');
      const earlier = (await store.runs(org)).find((r) => r.status === 'draft' && r.id !== id && yearOf(r.payDate) === yearOf(run.payDate) && before(r, run));
      if (earlier) throw new PayrollError(`Approve or void pay run ${earlier.number} first, because it pays out earlier.`, 409);
      await this.recompute(store, org, run);
      const checks = await store.checks(org, id);
      if (!checks.length) throw new PayrollError('This pay run has nobody in it.');
      const short = checks.filter((c) => c.result.netCents < 0);
      if (short.length) throw new PayrollError(`Take-home pay is below zero for ${names(short)}.`);
      await store.updateRun(org, id, { status: 'approved', approvedBy: by, approvedAt: at.toISOString() });
      await store.log(org, 'APPROVE', 'PayRun', id, by);
    });
  }

  reopen(org: string, id: string, by: string): Promise<void> {
    return this.store.change(org, async (store) => {
      const run = await this.need(store, org, id);
      this.refuseFrom(run, ['approved'], 'sent back to draft');
      await this.refuseWhenLater(store, org, run);
      await store.updateRun(org, id, { status: 'draft', approvedBy: null, approvedAt: null });
      await store.log(org, 'UPDATE', 'PayRun', id, by, ['status']);
    });
  }

  private async refuseWhenLater(store: PayrollStore, org: string, run: PayRun): Promise<void> {
    const later = (await store.runs(org)).find((r) => ['approved', 'paid'].includes(r.status) && r.id !== run.id && yearOf(r.payDate) === yearOf(run.payDate) && before(run, r));
    if (later) throw new PayrollError(`Pay run ${later.number} comes after this one and is already approved.`, 409);
  }

  void(org: string, id: string, by: string): Promise<void> {
    return this.store.change(org, async (store) => {
      const run = await this.need(store, org, id);
      this.refuseFrom(run, ['draft', 'approved'], 'voided');
      if (run.status === 'approved') await this.refuseWhenLater(store, org, run);
      await store.updateRun(org, id, { status: 'void' });
      await store.log(org, 'VOID', 'PayRun', id, by);
    });
  }

  async pay(org: string, id: string, by: string, at = new Date()): Promise<void> {
    await this.store.change(org, async (store) => {
      const run = await this.need(store, org, id);
      this.refuseFrom(run, ['approved'], 'marked paid');
      const earlier = (await store.runs(org)).find((r) => r.status === 'approved' && r.id !== id && before(r, run));
      if (earlier) throw new PayrollError(`Mark pay run ${earlier.number} paid first, because it pays out earlier.`, 409);
      await store.updateRun(org, id, { status: 'paid', paidBy: by, paidAt: at.toISOString() });
      await store.log(org, 'UPDATE', 'PayRun', id, by, ['paid']);
    });
    await this.post(org, id, by);
  }

  async post(org: string, id: string, by: string): Promise<void> {
    const run = await this.need(this.store, org, id);
    if (run.status !== 'paid') throw new PayrollError('Only a paid run goes in the ledger.', 409);
    if (run.journalNumber) return;
    const s = await this.settings(org);
    try {
      const journalNumber = await this.ledger.post(org, {
        reference: `PAYRUN-${run.number}`,
        date: run.payDate,
        description: `Payroll ${run.number} (${run.periodStart} to ${run.periodEnd})`,
        totals: run.totals,
        accounts: s.accounts,
        label: `Payroll ${run.number}`,
      });
      await this.store.updateRun(org, id, { journalNumber, journalError: null });
      await this.store.log(org, 'POST', 'PayRun', id, by);
    } catch (e) {
      await this.store.updateRun(org, id, { journalError: text((e as Error).message, 500) || 'The ledger did not take the entry.' });
    }
  }

  private async achCompany(org: string): Promise<{ company: AchCompany | null; problems: string[] }> {
    const [{ companyName, ach }, { offsetSecret }] = await Promise.all([this.settings(org), this.store.settings(org)]);
    const problems = [
      !ach.odfiRouting && 'Your bank’s routing number is missing in payroll settings.',
      !ach.odfiName && 'Your bank’s name is missing in payroll settings.',
      !ach.originId && 'The origin ID from your bank is missing in payroll settings.',
      !ach.companyId && 'The company ID from your bank is missing in payroll settings.',
      !(ach.companyName || companyName) && 'The company name is missing in payroll settings.',
      ach.balanced && (!offsetSecret || !ach.offsetRouting) && 'The company account for balanced files is missing in payroll settings.',
    ].filter((p): p is string => !!p);
    if (problems.length) return { company: null, problems };
    const name = companyName || ach.companyName;
    const offset = ach.balanced ? { routing: ach.offsetRouting, account: this.box.open(offsetSecret as string), type: ach.offsetType } : null;
    return { company: { odfiRouting: ach.odfiRouting, odfiName: ach.odfiName, originId: ach.originId, companyId: ach.companyId, originName: name, companyName: ach.companyName || name, offset }, problems: [] };
  }

  private async gather(org: string, id: string): Promise<{ run: PayRun; checks: number; lines: (DepositView['lines'][number] & { entry: AchEntry | null })[] }> {
    const { run, checks } = await this.run(org, id);
    const people = await this.store.people(org);
    const paid = checks.filter((c) => c.profile.paymentMethod === 'direct_deposit' && c.result.netCents > 0);
    const lines = paid.map((c) => {
      const p = people.find((x) => x.id === c.personId);
      const bank = p?.bankSecret ? (JSON.parse(this.box.open(p.bankSecret)) as { routing: string; account: string }) : null;
      const entry = bank && p ? { name: c.name, id: c.personId.slice(-15), routing: bank.routing, account: bank.account, type: p.bankType, amountCents: c.result.netCents } : null;
      return { personId: c.personId, name: c.name, amountCents: c.result.netCents, accountLast4: p?.bankLast4 ?? '', problem: entry ? '' : 'No bank account on file', entry };
    });
    return { run, lines, checks: checks.length - paid.length };
  }

  async deposit(org: string, id: string): Promise<DepositView> {
    const [{ run, lines, checks }, { problems }] = await Promise.all([this.gather(org, id), this.achCompany(org)]);
    const all = [...problems];
    if (!['approved', 'paid'].includes(run.status)) all.push('Approve the pay run first.');
    if (!lines.length) all.push('Nobody in this run is paid by direct deposit.');
    if (lines.some((l) => l.problem)) all.push(`Add a bank account for ${names(lines.filter((l) => l.problem))}, or pay them by check.`);
    return { runNumber: run.number, payDate: run.payDate, checks, lines: lines.map(({ entry: _entry, ...l }) => l), totalCents: lines.reduce((t, l) => t + l.amountCents, 0), problems: all };
  }

  async depositFile(org: string, id: string, by: string, at = new Date()): Promise<{ name: string; text: string }> {
    const { problems } = await this.deposit(org, id);
    if (problems.length) throw new PayrollError(problems[0], 409);
    const [{ run, lines }, { company }] = await Promise.all([this.gather(org, id), this.achCompany(org)]);
    try {
      const file = buildAchFile({ company: company as AchCompany, entries: lines.map((l) => l.entry as AchEntry), effectiveDate: run.payDate, description: 'PAYROLL', createdAt: at });
      await this.store.log(org, 'EXPORT', 'PayRun', id, by, ['direct deposit file']);
      return { name: `payroll-${run.number}-${run.payDate}.ach`, text: file.text };
    } catch (e) {
      throw new PayrollError((e as Error).message, 409);
    }
  }

  async personByEmail(org: string, email: string): Promise<PayPerson | undefined> {
    return (await this.store.people(org)).find((p) => p.email === email.toLowerCase());
  }

  async stub(org: string, checkId: string, own?: string): Promise<StubView> {
    const check = await this.store.check(org, checkId);
    const run = check && (await this.store.run(org, check.runId));
    const mine = own === undefined || (run?.status === 'paid' && check?.personId === (await this.personByEmail(org, own))?.id);
    if (!check || !run || !mine) throw new PayrollError('That pay stub is not in Books.', 404);
    const year = await this.store.checksInYear(org, yearOf(run.payDate), ['approved', 'paid']);
    const prior = year.filter((c) => c.personId === check.personId && before(c, run));
    const ytd: StubView['ytd'] = { grossCents: 0, netCents: 0, taxes: {}, deductions: {} };
    for (const { result } of [...prior, check]) {
      ytd.grossCents += result.grossCents;
      ytd.netCents += result.netCents;
      for (const t of result.taxes) ytd.taxes[t.code] = (ytd.taxes[t.code] ?? 0) + t.amountCents;
      for (const d of result.deductions) ytd.deductions[d.code] = (ytd.deductions[d.code] ?? 0) + d.amountCents;
    }
    const { companyName } = await this.settings(org);
    return { companyName, run: { number: run.number, periodStart: run.periodStart, periodEnd: run.periodEnd, payDate: run.payDate, status: run.status }, check, ytd };
  }

  async ownStubs(org: string, email: string, years: number[]): Promise<{ id: string; payDate: string; grossCents: number; netCents: number }[]> {
    const person = await this.personByEmail(org, email);
    if (!person) return [];
    const lists = await Promise.all(years.map((y) => this.store.checksInYear(org, y, ['paid'])));
    return lists
      .flat()
      .filter((c: CheckInRun) => c.personId === person.id)
      .sort((a, b) => b.payDate.localeCompare(a.payDate) || b.number - a.number)
      .map((c) => ({ id: c.id, payDate: c.payDate, grossCents: c.result.grossCents, netCents: c.result.netCents }));
  }
}
