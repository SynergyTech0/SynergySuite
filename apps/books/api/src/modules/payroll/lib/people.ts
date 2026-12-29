import type { Deduction, PayProfile } from './calc';
import { cents, num, oneOf, PayrollError, text, type Input } from './parse';
import { validAccount, validRouting, type AccountType } from './nacha';
import type { CheckProfile, HrPerson, PayPerson, PaySetup } from './types';

const STATUSES = ['single', 'married', 'head'] as const;

export const workerKeyFor = (name: string, taken: Set<string>): string => {
  const base =
    name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, ' ')
      .trim() || 'worker';
  let key = base;
  for (let i = 2; taken.has(key); i++) key = `${base} ${i}`;
  return key;
};

export function readSetup(b: Input): PaySetup {
  const workState = text(b.workState, 2).toUpperCase();
  if (!/^[A-Z]{2}$/.test(workState)) throw new PayrollError('Enter the work state as two letters, like NC.');
  const setup: PaySetup = {
    payType: oneOf(b.payType, ['salary', 'hourly'], 'Pay type'),
    annualSalaryCents: cents(b.annualSalary, 'Annual salary'),
    hourlyRateCents: cents(b.hourlyRate, 'Hourly rate'),
    filingStatus: oneOf(b.filingStatus, STATUSES, 'Filing status'),
    multipleJobs: b.multipleJobs === true,
    dependentsCents: cents(b.dependents, 'Dependents'),
    otherIncomeCents: cents(b.otherIncome, 'Other income'),
    deductionsCents: cents(b.deductions, 'Deductions'),
    extraWithholdingCents: cents(b.extraWithholding, 'Extra withholding'),
    w4Exempt: b.w4Exempt === true,
    workState,
    stateMethod: oneOf(b.stateMethod ?? 'table', ['table', 'flat'], 'State withholding'),
    stateRatePercent: num(b.stateRatePercent, 'State rate', { max: 20 }),
    stateFilingStatus: oneOf(b.stateFilingStatus ?? '', ['', ...STATUSES], 'State filing status'),
    stateAllowances: Math.round(num(b.stateAllowances, 'State allowances', { max: 99 })),
    stateExtraWithholdingCents: cents(b.stateExtraWithholding, 'Extra state withholding'),
    stateExempt: b.stateExempt === true,
    paymentMethod: oneOf(b.paymentMethod, ['direct_deposit', 'check'], 'Paid by'),
  };
  if (setup.payType === 'salary' && !setup.annualSalaryCents) throw new PayrollError('Enter the annual salary.');
  if (setup.payType === 'hourly' && !setup.hourlyRateCents) throw new PayrollError('Enter the hourly rate.');
  return setup;
}

export function readDeduction(b: Input, id: string): Deduction & { active: boolean } {
  const name = text(b.name, 120);
  if (!name) throw new PayrollError('Name the deduction.');
  const byPercent = b.percent !== undefined && b.percent !== null && b.percent !== '';
  const amountCents = byPercent ? null : cents(b.amount, 'Amount');
  const percent = byPercent ? num(b.percent, 'Percent', { max: 100 }) : null;
  if (!amountCents && !percent) throw new PayrollError('Enter an amount or a percent for the deduction.');
  return {
    id,
    name,
    kind: oneOf(b.kind, ['pretax_retirement', 'pretax_benefit', 'roth_retirement', 'posttax'], 'Deduction kind'),
    amountCents,
    percent,
    matchPercent: num(b.matchPercent, 'Employer match', { max: 1000 }),
    matchCapPercent: num(b.matchCapPercent, 'Match limit', { max: 100 }),
    annualLimitCents: cents(b.annualLimit, 'Yearly limit'),
    active: true,
  };
}

export function readBank(b: Input): { routing: string; account: string; type: AccountType } {
  const routing = text(b.routing, 20).replace(/\D/g, '');
  const account = text(b.account, 40).replace(/\s/g, '');
  if (!validRouting(routing)) throw new PayrollError('That routing number is not valid.');
  if (!validAccount(account)) throw new PayrollError('An account number has up to 17 letters or digits.');
  return { routing, account, type: oneOf(b.type, ['checking', 'savings'], 'Account type') };
}

export function toCalc(setup: PaySetup, deductions: PayPerson['deductions']): PayProfile {
  return {
    payType: setup.payType,
    annualSalaryCents: setup.annualSalaryCents,
    hourlyRateCents: setup.hourlyRateCents,
    w4: {
      filingStatus: setup.filingStatus,
      multipleJobs: setup.multipleJobs,
      dependents: setup.dependentsCents / 100,
      otherIncome: setup.otherIncomeCents / 100,
      deductions: setup.deductionsCents / 100,
      extraWithholding: setup.extraWithholdingCents / 100,
      exempt: setup.w4Exempt,
    },
    state: setup.workState,
    stateMethod: setup.stateMethod,
    stateRatePercent: setup.stateRatePercent,
    stateW4: {
      filingStatus: setup.stateFilingStatus || setup.filingStatus,
      allowances: setup.stateAllowances,
      extraWithholding: setup.stateExtraWithholdingCents / 100,
      exempt: setup.stateExempt,
    },
    deductions: deductions.filter((d) => d.active),
  };
}

export const checkProfile = (p: PayPerson, setup: PaySetup): CheckProfile => ({
  payType: setup.payType,
  workState: setup.workState,
  paymentMethod: setup.paymentMethod,
  accountLast4: p.bankLast4,
  title: p.title,
  department: p.department,
});

export function fromHr(h: HrPerson, before: PayPerson | undefined, taken: Set<string>): Omit<PayPerson, 'id'> & { id?: string } {
  const facts = { hrId: h.id, email: h.email.toLowerCase(), name: h.name, title: h.title, department: h.department, startDate: h.startDate, endDate: h.endDate, active: h.active };
  if (before) return { ...before, ...facts };
  return { ...facts, workerKey: workerKeyFor(h.name, taken), inPayroll: false, setup: null, deductions: [], bankLast4: '', bankType: 'checking', bankSecret: null };
}
