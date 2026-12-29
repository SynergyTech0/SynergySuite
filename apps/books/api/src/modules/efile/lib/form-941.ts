import { derive, fromSources, known, minus, missing, mulRate, sum, type Figure, type Source } from './figure';
import type { YearRules } from './rules';
import { socialSecurityTaxable, type PayStatement } from './w2';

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

export function buildForm941(input: Form941Input, quarter: 1 | 2 | 3 | 4, rules: YearRules): Form941 {
  const year = input.statements.filter((p) => p.payDate.startsWith(`${rules.year}-`));
  const capped = socialSecurityTaxable(year, rules);
  const mine = year.filter((p) => quarterOf(p.payDate) === quarter).sort((a, b) => a.payDate.localeCompare(b.payDate));
  const problems: string[] = [];

  const add = (pick: (p: PayStatement) => number | null, label: string): Figure => {
    if (!mine.length) return missing(`There are no paychecks in quarter ${quarter} of ${rules.year}.`);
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

  const line2 = add((p) => p.federalWages, 'Federal wages');
  const line3 = add((p) => p.federalTax, 'Federal income tax');
  const line5a = add((p) => capped.get(p.id) ?? null, 'Social Security wages');
  const line5c = add((p) => p.medicareWages, 'Medicare wages');
  const line5d = add((p) => (p.medicareWages === null ? null : (extra.get(p.id) as number)), 'Medicare wages');
  const tax5a = derive([line5a], (w) => mulRate(w, rules.socialSecurityRate * 2));
  const tax5c = derive([line5c], (w) => mulRate(w, rules.medicareRate * 2));
  const tax5d = derive([line5d], (w) => mulRate(w, rules.additionalMedicareRate));
  const line5e = sum(tax5a, tax5c, tax5d);
  const line6 = sum(line3, line5e);
  const withheld = add((p) => p.socialSecurityTax + p.medicareTax + p.additionalMedicareTax, 'Employee tax');
  const employeeShare = derive([tax5a, tax5c, tax5d], (a, c, d) => Math.round(a / 2) + Math.round(c / 2) + d);
  const line7 = minus(withheld, employeeShare);
  if (line7.cents !== null && Math.abs(line7.cents) > Math.max(10, mine.length * 2)) {
    problems.push('Social Security and Medicare tax withheld does not match the wages. Fix the paychecks before filing.');
  }
  const line10 = sum(line6, line7);
  const line12 = derive([line10], (x) => Math.max(0, x));
  const line13 = input.deposits === null ? missing('Books does not know which payroll tax deposits were made this quarter.') : fromSources(input.deposits);

  const liabilities: { date: string; cents: number }[] = [];
  if (line12.cents !== null) {
    const employer = (line5e.cents as number) - (employeeShare.cents as number);
    const base = mine.map((p) => ({ p, weight: mulRate(capped.get(p.id) as number, rules.socialSecurityRate) + mulRate(p.medicareWages as number, rules.medicareRate) }));
    const totalWeight = base.reduce((t, b) => t + b.weight, 0);
    let weight = 0;
    let given = 0;
    for (const { p, weight: w } of base) {
      weight += w;
      const upTo = totalWeight ? Number((BigInt(employer) * BigInt(weight) * 2n + BigInt(totalWeight)) / (2n * BigInt(totalWeight))) : 0;
      const cents = p.federalTax + p.socialSecurityTax + p.medicareTax + p.additionalMedicareTax + upTo - given;
      given = upTo;
      const day = liabilities.find((l) => l.date === p.payDate);
      if (day) day.cents += cents;
      else liabilities.push({ date: p.payDate, cents });
    }
  }
  const first = (quarter - 1) * 3 + 1;
  const months = [0, 1, 2].map((i) =>
    liabilities.filter((l) => Number(l.date.slice(5, 7)) === first + i).reduce((t, l) => t + l.cents, 0),
  ) as [number, number, number];

  let schedule: Form941['schedule'] = 'unknown';
  const oneDay = liabilities.some((l) => l.cents >= 10_000_000);
  if (line12.cents !== null) {
    if (!oneDay && (line12.cents < rules.depositNotRequiredUnder || (input.priorQuarterTax !== null && input.priorQuarterTax < rules.depositNotRequiredUnder))) schedule = 'none';
    else if (oneDay) schedule = 'semiweekly';
    else if (input.lookbackTax !== null) schedule = input.lookbackTax > rules.semiweeklyLookbackOver ? 'semiweekly' : 'monthly';
    else problems.push('Books needs the payroll tax from the earlier lookback year to pick the deposit schedule.');
  }
  if (input.activeOnThe12th === null) problems.push('How many people were on payroll for the pay period that includes the 12th of the last month?');

  return {
    year: rules.year,
    quarter,
    dueDate: rules.due.form941[quarter - 1],
    lines: {
      '1': input.activeOnThe12th === null ? missing('Employee count for line 1.') : known(input.activeOnThe12th),
      '2': line2,
      '3': line3,
      '5a': line5a,
      '5a-tax': tax5a,
      '5c': line5c,
      '5c-tax': tax5c,
      '5d': line5d,
      '5d-tax': tax5d,
      '5e': line5e,
      '6': line6,
      '7': line7,
      '10': line10,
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
