import { derive, fromSources, known, minus, missing, mulRate, sum, type Figure, type Source } from './figure';
import type { YearRules } from './rules';
import type { PayStatement } from './w2';

export type StateUnemployment = 'paid-in-full-on-time' | 'late-or-partly-excluded' | 'all-excluded' | 'unknown';

export interface Form940 {
  year: number;
  dueDate: string;
  states: string[];
  creditReductionStates: string[];
  lines: Record<'3' | '4' | '5' | '6' | '7' | '8' | '9' | '10' | '11' | '12' | '13' | '14' | '15a', Figure>;
  quarters: [number, number, number, number] | null;
  problems: string[];
}

export function buildForm940(
  input: { statements: PayStatement[]; exempt: Source[]; deposits: Source[] | null; stateUnemployment: StateUnemployment },
  rules: YearRules,
): Form940 {
  const mine = input.statements
    .filter((p) => p.payDate.startsWith(`${rules.year}-`))
    .sort((a, b) => a.payDate.localeCompare(b.payDate) || a.id.localeCompare(b.id));
  const problems: string[] = [];
  const states = [...new Set(mine.map((p) => p.state).filter((s): s is string => !!s))].sort();
  const creditReductionStates = states.filter((s) => rules.futaCreditReductionStates.includes(s));
  if (mine.some((p) => !p.state)) problems.push('A paycheck has no work state.');

  const line3 = mine.length
    ? fromSources(mine.map((p) => ({ kind: p.imported ? 'imported-pay' : 'paycheck', id: p.id, cents: p.gross, label: p.payDate })))
    : missing(`There are no ${rules.year} paychecks in Books.`);
  const benefits = mine
    .filter((p) => p.futaExempt)
    .map((p): Source => ({ kind: p.imported ? 'imported-pay' : 'paycheck', id: p.id, cents: p.futaExempt as number, label: `${p.payDate} exempt benefits` }));
  const line4 = fromSources([...benefits, ...input.exempt]);

  const paid = new Map<string, number>();
  const taxableByQuarter: [number, number, number, number] = [0, 0, 0, 0];
  let over = 0;
  for (const p of mine) {
    const before = paid.get(p.employeeId) ?? 0;
    const wages = p.gross - (p.futaExempt ?? 0);
    const taxable = Math.max(0, Math.min(wages, rules.futaWageBase - before));
    paid.set(p.employeeId, before + wages);
    over += wages - taxable;
    taxableByQuarter[Math.ceil(Number(p.payDate.slice(5, 7)) / 3) - 1] += taxable;
  }
  const exempt = input.exempt.reduce((t, s) => t + s.cents, 0);
  if (exempt > 0) problems.push('Exempt payments were entered. Check with an accountant how they fall per employee before filing.');

  const line5 = known(over);
  const line6 = sum(line4, line5);
  const line7 = minus(line3, line6);
  const line8 = derive([line7], (w) => mulRate(w, rules.futaRate));
  const unknownState = missing('Were state unemployment taxes paid in full and on time?');
  const status = input.stateUnemployment;
  const line9 = status === 'unknown' ? unknownState : status === 'all-excluded' ? derive([line7], (w) => mulRate(w, 0.054)) : known(0);
  const line10 =
    status === 'unknown' ? unknownState : status === 'late-or-partly-excluded' ? missing('Line 10 needs the state unemployment worksheet from the Form 940 instructions.') : known(0);
  const line11 = creditReductionStates.length ? missing(`Line 11 needs Schedule A for ${creditReductionStates.join(', ')}.`) : known(0);
  const line12 = sum(line8, line9, line10, line11);
  const line13 = input.deposits === null ? missing('Books does not know which unemployment tax deposits were made this year.') : fromSources(input.deposits);

  let quarters: Form940['quarters'] = null;
  if (line12.cents !== null && line12.cents > rules.futaQuarterlyDetailOver && exempt === 0) {
    const rate = status === 'all-excluded' ? rules.futaRate + 0.054 : rules.futaRate;
    let running = 0;
    let given = 0;
    quarters = taxableByQuarter.map((w, i) => {
      running += w;
      const upTo = i === 3 ? (line12.cents as number) : mulRate(running, rate);
      const cents = upTo - given;
      given = upTo;
      return cents;
    }) as [number, number, number, number];
  }

  return {
    year: rules.year,
    dueDate: rules.due.form940,
    states,
    creditReductionStates,
    lines: {
      '3': line3,
      '4': line4,
      '5': line5,
      '6': line6,
      '7': line7,
      '8': line8,
      '9': line9,
      '10': line10,
      '11': line11,
      '12': line12,
      '13': line13,
      '14': derive([line12, line13], (tax, deposit) => Math.max(0, tax - deposit)),
      '15a': derive([line12, line13], (tax, deposit) => Math.max(0, deposit - tax)),
    },
    quarters,
    problems,
  };
}
