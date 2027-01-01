import { derive, fromSources, known, minus, missing, mulRate, sum, type Figure, type Source } from './figure';
import type { YearRules } from './rules';
import { notWithheld, socialSecurityTaxable, type PayStatement } from './w2';

export interface Form941 {
  year: number;
  quarter: 1 | 2 | 3 | 4;
  dueDate: string;
  lines: Record<'1' | '2' | '3' | '5a' | '5a-tax' | '5c' | '5c-tax' | '5d' | '5d-tax' | '5e' | '6' | '7' | '10' | '12' | '13' | '14' | '15a', Figure>;
  schedule: 'none' | 'monthly' | 'semiweekly' | 'unknown';
  liabilities: { date: string; cents: number }[];
  months: [number, number, number];
  problems: string[];
}

export interface Form941Input {
  statements: PayStatement[];
  deposits: Source[] | null;
  lookbackTax: number | null;
  priorQuarterTax: number | null;
  activeOnThe12th: number | null;
}

const quarterOf = (date: string): number => Math.ceil(Number(date.slice(5, 7)) / 3);

const pay = (p: PayStatement, cents: number): Source => ({ kind: p.imported ? 'imported-pay' : 'paycheck', id: p.id, cents, label: p.payDate });

export interface PayrollTax {
  wages: Figure;
  incomeTax: Figure;
  ssWages: Figure;
  ssTax: Figure;
  medicareWages: Figure;
  medicareTax: Figure;
  extraWages: Figure;
  extraTax: Figure;
  employmentTax: Figure;
  beforeAdjustments: Figure;
  adjustments: Figure;
  total: Figure;
  liabilities: { date: string; cents: number }[];
  problems: string[];
}

export function payrollTax(statements: PayStatement[], included: (p: PayStatement) => boolean, period: string, rules: YearRules): PayrollTax {
  const year = statements.filter((p) => p.payDate.startsWith(`${rules.year}-`));
  const capped = socialSecurityTaxable(year, rules);
  const mine = year.filter(included).sort((a, b) => a.payDate.localeCompare(b.payDate));
  const problems: string[] = [];

  const add = (pick: (p: PayStatement) => number | null, label: string): Figure => {
    if (!mine.length) return missing(`There are no paychecks in ${period}.`);
    const gaps = mine.filter((p) => pick(p) === null);
    if (gaps.length) return missing(...gaps.map((p) => `${label} is missing on the paycheck dated ${p.payDate}.`));
    return fromSources(mine.map((p) => pay(p, pick(p) as number)).filter((s) => s.cents !== 0));
  };

  const medicareBefore = new Map<string, number>();
  const extra = new Map<string, number>();
  for (const p of [...year].sort((a, b) => a.payDate.localeCompare(b.payDate) || a.id.localeCompare(b.id))) {
    const before = medicareBefore.get(p.employeeId) ?? 0;
    const after = before + (p.medicareWages ?? 0);
    extra.set(p.id, Math.max(0, after - Math.max(before, rules.additionalMedicareStart)));
    medicareBefore.set(p.employeeId, after);
  }

  const wages = add((p) => p.federalWages, 'Federal wages');
  const incomeTax = add((p) => p.federalTax + notWithheld(p).federalTax, 'Federal income tax');
  const ssWages = add((p) => capped.get(p.id) ?? null, 'Social Security wages');
  const medicareWages = add((p) => p.medicareWages, 'Medicare wages');
  const extraWages = add((p) => (p.medicareWages === null ? null : (extra.get(p.id) as number)), 'Medicare wages');
  const ssTax = derive([ssWages], (w) => mulRate(w, rules.socialSecurityRate * 2));
  const medicareTax = derive([medicareWages], (w) => mulRate(w, rules.medicareRate * 2));
  const extraTax = derive([extraWages], (w) => mulRate(w, rules.additionalMedicareRate));
  const employmentTax = sum(ssTax, medicareTax, extraTax);
  const beforeAdjustments = sum(incomeTax, employmentTax);
  const withheld = add((p) => p.socialSecurityTax + p.medicareTax + p.additionalMedicareTax + notWithheld(p).socialSecurityTax + notWithheld(p).medicareTax, 'Employee tax');
  const employeeShare = derive([ssTax, medicareTax, extraTax], (a, c, d) => Math.round(a / 2) + Math.round(c / 2) + d);
  const adjustments = minus(withheld, employeeShare);
  if (adjustments.cents !== null && Math.abs(adjustments.cents) > Math.max(10, mine.length * 2)) {
    problems.push('Social Security and Medicare tax withheld does not match the wages. Fix the paychecks before filing.');
  }
  const total = derive([sum(beforeAdjustments, adjustments)], (x) => Math.max(0, x));

  const liabilities: { date: string; cents: number }[] = [];
  if (total.cents !== null) {
    const employer = (employmentTax.cents as number) - (employeeShare.cents as number);
    const base = mine.map((p) => ({ p, weight: mulRate(capped.get(p.id) as number, rules.socialSecurityRate) + mulRate(p.medicareWages as number, rules.medicareRate) }));
    const totalWeight = base.reduce((t, b) => t + b.weight, 0);
    let weight = 0;
    let given = 0;
    for (const { p, weight: w } of base) {
      weight += w;
      const upTo = totalWeight ? Number((BigInt(employer) * BigInt(weight) * 2n + BigInt(totalWeight)) / (2n * BigInt(totalWeight))) : 0;
      const short = notWithheld(p);
      const cents = p.federalTax + p.socialSecurityTax + p.medicareTax + p.additionalMedicareTax + short.federalTax + short.socialSecurityTax + short.medicareTax + upTo - given;
      given = upTo;
      const day = liabilities.find((l) => l.date === p.payDate);
      if (day) day.cents += cents;
      else liabilities.push({ date: p.payDate, cents });
    }
  }

  return { wages, incomeTax, ssWages, ssTax, medicareWages, medicareTax, extraWages, extraTax, employmentTax, beforeAdjustments, adjustments, total, liabilities, problems };
}

export const taxInMonth = (liabilities: PayrollTax['liabilities'], month: number): number =>
  liabilities.filter((l) => Number(l.date.slice(5, 7)) === month).reduce((t, l) => t + l.cents, 0);

export function buildForm941(input: Form941Input, quarter: 1 | 2 | 3 | 4, rules: YearRules): Form941 {
  const tax = payrollTax(input.statements, (p) => quarterOf(p.payDate) === quarter, `quarter ${quarter} of ${rules.year}`, rules);
  const { liabilities, problems } = tax;
  const line12 = tax.total;
  const line13 = input.deposits === null ? missing('Books does not know which payroll tax deposits were made this quarter.') : fromSources(input.deposits);
  const first = (quarter - 1) * 3 + 1;
  const months = [taxInMonth(liabilities, first), taxInMonth(liabilities, first + 1), taxInMonth(liabilities, first + 2)] as [number, number, number];

  let schedule: Form941['schedule'] = 'unknown';
  const oneDay = liabilities.some((l) => l.cents >= 10_000_000);
  if (line12.cents !== null) {
    if (!oneDay && (line12.cents < rules.depositNotRequiredUnder || (input.priorQuarterTax !== null && input.priorQuarterTax < rules.depositNotRequiredUnder))) schedule = 'none';
    else if (oneDay) schedule = 'semiweekly';
    else if (input.lookbackTax !== null) schedule = input.lookbackTax > rules.semiweeklyLookbackOver ? 'semiweekly' : 'monthly';
    else problems.push('Books needs the payroll tax from the earlier lookback year to pick the deposit schedule.');
  }
  if (schedule === 'semiweekly') problems.push('This return also needs Schedule B, which Books does not prepare.');
  if (input.activeOnThe12th === null) problems.push('How many people were on payroll for the pay period that includes the 12th of the last month?');

  return {
    year: rules.year,
    quarter,
    dueDate: rules.due.form941[quarter - 1],
    lines: {
      '1': input.activeOnThe12th === null ? missing('Employee count for line 1.') : known(input.activeOnThe12th),
      '2': tax.wages,
      '3': tax.incomeTax,
      '5a': tax.ssWages,
      '5a-tax': tax.ssTax,
      '5c': tax.medicareWages,
      '5c-tax': tax.medicareTax,
      '5d': tax.extraWages,
      '5d-tax': tax.extraTax,
      '5e': tax.employmentTax,
      '6': tax.beforeAdjustments,
      '7': tax.adjustments,
      '10': sum(tax.beforeAdjustments, tax.adjustments),
      '12': line12,
      '13': line13,
      '14': derive([line12, line13], (tax, paid) => Math.max(0, tax - paid)),
      '15a': derive([line12, line13], (tax, paid) => Math.max(0, paid - tax)),
    },
    schedule,
    liabilities,
    months,
    problems,
  };
}
