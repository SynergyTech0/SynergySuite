import { derive, fromSources, missing, sum, type Figure, type Source } from './figure';
import { payrollTax, taxInMonth } from './form-941';
import type { YearRules } from './rules';
import type { PayStatement } from './w2';

export interface Form944 {
  year: number;
  dueDate: string;
  lines: Record<'1' | '2' | '4a' | '4a-tax' | '4c' | '4c-tax' | '4d' | '4d-tax' | '4e' | '5' | '6' | '7' | '9' | '10' | '11' | '12a', Figure>;
  schedule: 'none' | 'monthly' | 'semiweekly' | 'unknown';
  liabilities: { date: string; cents: number }[];
  months: number[];
  problems: string[];
}

export function buildForm944(input: { statements: PayStatement[]; deposits: Source[] | null; lookbackTax: number | null; toldToFile: boolean }, rules: YearRules): Form944 {
  const tax = payrollTax(input.statements, () => true, String(rules.year), rules);
  const problems = [...tax.problems];
  if (!input.toldToFile) problems.push('Form 944 is only for companies the IRS told in writing to file it.');
  const deposits = input.deposits === null ? missing('Books does not know which payroll tax deposits were made this year.') : fromSources(input.deposits);
  const total = tax.total.cents;
  let schedule: Form944['schedule'] = 'unknown';
  if (total !== null) {
    if (total < rules.depositNotRequiredUnder) schedule = 'none';
    else if (tax.liabilities.some((l) => l.cents >= 10_000_000)) schedule = 'semiweekly';
    else if (input.lookbackTax !== null) schedule = input.lookbackTax > rules.semiweeklyLookbackOver ? 'semiweekly' : 'monthly';
    else problems.push('Books needs the payroll tax from the earlier lookback year to pick the deposit schedule.');
  }
  if (schedule === 'semiweekly') problems.push('This return also needs Form 945-A, which Books does not prepare.');
  return {
    year: rules.year,
    dueDate: rules.due.form944,
    lines: {
      '1': tax.wages,
      '2': tax.incomeTax,
      '4a': tax.ssWages,
      '4a-tax': tax.ssTax,
      '4c': tax.medicareWages,
      '4c-tax': tax.medicareTax,
      '4d': tax.extraWages,
      '4d-tax': tax.extraTax,
      '4e': tax.employmentTax,
      '5': tax.beforeAdjustments,
      '6': tax.adjustments,
      '7': sum(tax.beforeAdjustments, tax.adjustments),
      '9': tax.total,
      '10': deposits,
      '11': derive([tax.total, deposits], (owed, paid) => Math.max(0, owed - paid)),
      '12a': derive([tax.total, deposits], (owed, paid) => Math.max(0, paid - owed)),
    },
    schedule,
    liabilities: tax.liabilities,
    months: Array.from({ length: 12 }, (_, i) => taxInMonth(tax.liabilities, i + 1)),
    problems,
  };
}
