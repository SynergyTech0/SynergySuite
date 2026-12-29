import { fromSources, missing, mulRate, sum, type Figure, type Source } from './figure';
import type { YearRules } from './rules';

export interface StatePay {
  state: string | null;
  wages: number | null;
  tax: number;
}

export interface PayStatement {
  id: string;
  imported: boolean;
  employeeId: string;
  payDate: string;
  gross: number;
  federalWages: number | null;
  socialSecurityWages: number | null;
  medicareWages: number | null;
  federalTax: number;
  socialSecurityTax: number;
  medicareTax: number;
  additionalMedicareTax: number;
  state: string | null;
  stateWages: number | null;
  stateTax: number;
  otherStates?: (StatePay & { state: string })[];
  retirement401k: number;
  healthCoverageCost: number | null;
  futaExempt?: number;
  rothRetirement?: number;
  notWithheld?: { federalTax: number; socialSecurityTax: number; medicareTax: number };
}

export interface W2 {
  employeeId: string;
  year: number;
  boxes: {
    wages: Figure;
    federalTax: Figure;
    socialSecurityWages: Figure;
    socialSecurityTax: Figure;
    medicareWages: Figure;
    medicareTax: Figure;
    retirement401k: Figure;
  };
  states: { state: string; wages: Figure; tax: Figure }[];
  problems: string[];
}

const NO_WAGE_TAX = ['AK', 'FL', 'NV', 'NH', 'SD', 'TN', 'TX', 'WA', 'WY'];

export const statePay = (p: PayStatement): StatePay[] => [{ state: p.state, wages: p.stateWages, tax: p.stateTax }, ...(p.otherStates ?? [])];

export const notWithheld = (p: PayStatement): NonNullable<PayStatement['notWithheld']> => p.notWithheld ?? { federalTax: 0, socialSecurityTax: 0, medicareTax: 0 };

export const paySource = (p: PayStatement, cents: number, label: string): Source => ({
  kind: p.imported ? 'imported-pay' : 'paycheck',
  id: p.id,
  cents,
  label: `${p.payDate} ${label}`,
});

function add(statements: PayStatement[], pick: (p: PayStatement) => number | null, label: string): Figure {
  const gaps = statements.filter((p) => pick(p) === null);
  if (gaps.length) return missing(...gaps.map((p) => `${label} is missing on the paycheck dated ${p.payDate}.`));
  return fromSources(statements.map((p) => paySource(p, pick(p) as number, label)).filter((s) => s.cents !== 0));
}

export function socialSecurityTaxable(statements: PayStatement[], rules: YearRules): Map<string, number | null> {
  const result = new Map<string, number | null>();
  const used = new Map<string, number>();
  for (const p of [...statements].sort((a, b) => a.payDate.localeCompare(b.payDate) || a.id.localeCompare(b.id))) {
    if (p.socialSecurityWages === null) {
      result.set(p.id, null);
      continue;
    }
    const before = used.get(p.employeeId) ?? 0;
    const taxable = Math.max(0, Math.min(p.socialSecurityWages, rules.socialSecurityWageBase - before));
    used.set(p.employeeId, before + taxable);
    result.set(p.id, taxable);
  }
  return result;
}

export function buildW2s(statements: PayStatement[], rules: YearRules): W2[] {
  const year = statements.filter((p) => p.payDate.startsWith(`${rules.year}-`));
  const capped = socialSecurityTaxable(year, rules);
  const people = [...new Set(year.map((p) => p.employeeId))];

  return people.map((employeeId) => {
    const mine = year.filter((p) => p.employeeId === employeeId);
    const problems: string[] = [];
    const boxes = {
      wages: add(mine, (p) => p.federalWages, 'Federal wages'),
      federalTax: add(mine, (p) => p.federalTax, 'Federal income tax'),
      socialSecurityWages: add(mine, (p) => capped.get(p.id) ?? null, 'Social Security wages'),
      socialSecurityTax: add(mine, (p) => p.socialSecurityTax, 'Social Security tax'),
      medicareWages: add(mine, (p) => p.medicareWages, 'Medicare wages'),
      medicareTax: sum(add(mine, (p) => p.medicareTax, 'Medicare tax'), add(mine, (p) => p.additionalMedicareTax, 'Additional Medicare tax')),
      retirement401k: add(mine, (p) => p.retirement401k, '401(k)'),
    };

    if (mine.some((p) => p.rothRetirement)) problems.push('Roth 401(k) pay goes in box 12 with code AA, which Books does not fill in yet.');

    const tolerance = mine.length;
    const short = (pick: 'socialSecurityTax' | 'medicareTax'): number => mine.reduce((t, p) => t + notWithheld(p)[pick], 0);
    const ssWages = boxes.socialSecurityWages.cents;
    if (ssWages !== null) {
      const expected = mulRate(ssWages, rules.socialSecurityRate);
      if (Math.abs(expected - (boxes.socialSecurityTax.cents ?? 0) - short('socialSecurityTax')) > tolerance) {
        problems.push('Social Security tax withheld does not match 6.2% of the wages.');
      }
    }
    const medWages = boxes.medicareWages.cents;
    if (medWages !== null) {
      const expected = mulRate(medWages, rules.medicareRate) + mulRate(Math.max(0, medWages - rules.additionalMedicareStart), rules.additionalMedicareRate);
      if (Math.abs(expected - (boxes.medicareTax.cents ?? 0) - short('medicareTax')) > tolerance) {
        problems.push('Medicare tax withheld does not match the Medicare rate.');
      }
    }

    if (mine.some((p) => !p.state)) problems.push('A paycheck has no work state.');
    const named = [...new Set(mine.flatMap((p) => statePay(p).map((s) => s.state)))].filter((s): s is string => !!s);
    const states = named.flatMap((state) => {
      const here = mine.filter((p) => statePay(p).some((s) => s.state === state));
      const part = (p: PayStatement): StatePay => statePay(p).find((s) => s.state === state) as StatePay;
      const tax = add(here, (p) => part(p).tax, `${state} income tax`);
      if (NO_WAGE_TAX.includes(state)) {
        if (tax.cents) problems.push(`${state} has no income tax on wages, but tax was withheld for it.`);
        return [];
      }
      return [{ state, wages: add(here, (p) => part(p).wages, `${state} wages`), tax }];
    });
    return { employeeId, year: rules.year, boxes, states, problems };
  });
}
