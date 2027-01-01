import { derive, known, minus, missing, mulRate, sum, wholeDollars, type Figure, type Source } from './figure';
import type { YearRules } from './rules';

export const INCOME_LINES = ['1a', '1b', '2', '4', '5', '6', '7', '8', '9', '10'] as const;
export const DEDUCTION_LINES = ['12', '13', '14', '15', '16', '17', '18', '19', '20', '21', '22', '23', '24', '25', '26'] as const;
export const BALANCE_LINES = ['L1', 'L2a', 'L2b', 'L3', 'L4', 'L5', 'L6', 'L7', 'L8', 'L9', 'L10a', 'L10b', 'L11', 'L12', 'L13a', 'L13b', 'L14', 'L16', 'L17', 'L18', 'L19', 'L20', 'L21', 'L22a', 'L22b', 'L23', 'L24', 'L25', 'L26', 'L27'] as const;
export const SPECIAL_LINES = ['meals-50', 'not-deductible', 'federal-income-tax', 'tax-exempt-income'] as const;

export type ReturnLine = (typeof INCOME_LINES)[number] | (typeof DEDUCTION_LINES)[number] | (typeof BALANCE_LINES)[number] | (typeof SPECIAL_LINES)[number];

const ASSET_LINES = new Set<string>(['L1', 'L2a', 'L2b', 'L3', 'L4', 'L5', 'L6', 'L7', 'L8', 'L9', 'L10a', 'L10b', 'L11', 'L12', 'L13a', 'L13b', 'L14']);

export interface AccountActivity {
  accountId: string;
  number: string;
  name: string;
  type: 'ASSET' | 'LIABILITY' | 'EQUITY' | 'REVENUE' | 'EXPENSE';
  line: ReturnLine | null;
  opening: number;
  closing: number;
  entries: Source[];
}

export interface Form1120Input {
  accounts: AccountActivity[];
  taxDepreciation: Figure | null;
  lossCarryforward: Figure | null;
  specialDeductions: Figure | null;
  creditsAndOtherTaxes: Figure | null;
  payments: Source[] | null;
  capitalTransactionsReviewed: boolean;
}

export interface Form1120 {
  year: number;
  dueDate: string;
  lines: Record<string, Figure>;
  balanceSheet: Record<string, { opening: Figure; closing: Figure }>;
  balanceSheetRequired: boolean | null;
  reconciliation: Record<string, Figure>;
  retainedEarnings: Record<string, Figure>;
  unmapped: { accountId: string; number: string; name: string; cents: number }[];
  problems: string[];
}

const rounded = (f: Figure): Figure => (f.cents === null ? f : { ...f, cents: wholeDollars(f.cents) });

const flow = (a: AccountActivity): number => a.entries.reduce((t, e) => t + e.cents, 0);

export function buildForm1120(input: Form1120Input, rules: YearRules): Form1120 {
  const { accounts } = input;
  const problems: string[] = [];
  const income = accounts.filter((a) => a.type === 'REVENUE' || a.type === 'EXPENSE');
  const active = income.filter((a) => flow(a) !== 0 || a.entries.length > 0);
  const unmapped = accounts
    .filter((a) => !a.line && (a.type === 'REVENUE' || a.type === 'EXPENSE' ? a.entries.length > 0 : a.opening !== 0 || a.closing !== 0))
    .map((a) => ({ accountId: a.accountId, number: a.number, name: a.name, cents: a.type === 'REVENUE' || a.type === 'EXPENSE' ? flow(a) : a.closing }));
  const incomeGaps = active.filter((a) => !a.line).map((a) => `Pick a return line for ${a.number} ${a.name}.`);
  const balanceGaps = accounts
    .filter((a) => a.type !== 'REVENUE' && a.type !== 'EXPENSE' && !a.line && (a.opening !== 0 || a.closing !== 0))
    .map((a) => `Pick a balance sheet line for ${a.number} ${a.name}.`);

  const asIncome = new Set<string>([...INCOME_LINES.filter((l) => l !== '1b' && l !== '2'), 'tax-exempt-income']);
  const signed = (a: AccountActivity): Source[] => {
    const natural = a.type === 'REVENUE';
    const wanted = asIncome.has(a.line as string);
    return a.entries.map((e) => (natural === wanted ? e : { ...e, cents: 0 - e.cents }));
  };
  const line = (code: ReturnLine): Figure => {
    const sources = active.filter((a) => a.line === code).flatMap(signed);
    return known(sources.reduce((t, s) => t + s.cents, 0), sources);
  };
  const gated = (f: Figure): Figure => (incomeGaps.length ? missing(...incomeGaps) : f);

  const lines: Record<string, Figure> = {};
  for (const code of INCOME_LINES) lines[code] = rounded(line(code));
  lines['1c'] = minus(lines['1a'], lines['1b']);
  lines['3'] = minus(lines['1c'], lines['2']);
  if ((lines['8'].cents || lines['9'].cents) && !input.capitalTransactionsReviewed) {
    problems.push('Asset sales need Schedule D or Form 4797 before lines 8 and 9 can be used.');
    lines['8'] = missing('Schedule D for line 8.');
    lines['9'] = missing('Form 4797 for line 9.');
  }
  lines['11'] = gated(sum(lines['3'], lines['4'], lines['5'], lines['6'], lines['7'], lines['8'], lines['9'], lines['10']));

  const meals = line('meals-50');
  const mealsAllowed = derive([meals], (m) => m / 2);
  for (const code of DEDUCTION_LINES) lines[code] = rounded(line(code));
  lines['26'] = rounded(sum(line('26'), mealsAllowed));

  const bookDepreciation = lines['20'];
  if (input.taxDepreciation) lines['20'] = rounded(input.taxDepreciation);
  else if (bookDepreciation.cents !== 0) lines['20'] = missing('Form 4562: the depreciation the tax rules allow, which can differ from the books.');

  const contributions = lines['19'];
  const beforeGifts = minus(lines['11'], sum(...DEDUCTION_LINES.filter((l) => l !== '19').map((l) => lines[l])));
  if (contributions.cents) {
    lines['19'] = rounded(
      derive([contributions, beforeGifts], (gifts, base) => {
        const room = Math.max(0, base);
        return Math.max(0, Math.min(gifts, mulRate(room, rules.charitableCeiling)) - mulRate(room, rules.charitableFloor));
      }),
    );
    problems.push('Charitable gifts are limited to 10% of taxable income, less a 1% floor. Keep the unused part for the carryover record.');
  }
  lines['27'] = gated(sum(...DEDUCTION_LINES.map((l) => lines[l])));
  lines['28'] = minus(lines['11'], lines['27']);
  const inLoss = lines['28'].cents !== null && lines['28'].cents <= 0;
  const carry = input.lossCarryforward ?? (inLoss ? known(0) : missing('Losses carried forward from earlier returns (enter zero if there are none).'));
  lines['29a'] = rounded(derive([lines['28'], carry], (taxable, loss) => Math.max(0, Math.min(loss, mulRate(Math.max(0, taxable), rules.netOperatingLossLimit)))));
  lines['29b'] = input.specialDeductions ?? (lines['4'].cents ? missing('Schedule C for the dividends on line 4.') : known(0));
  lines['29c'] = sum(lines['29a'], lines['29b']);
  lines['30'] = minus(lines['28'], lines['29c']);

  const incomeTax = rounded(derive([lines['30']], (t) => mulRate(Math.max(0, t), rules.corporateRate)));
  const other = input.creditsAndOtherTaxes ?? missing('Credits and other taxes on Schedule J (enter zero if there are none).');
  lines['31'] = sum(incomeTax, other);
  lines['33'] = input.payments === null ? missing('Estimated tax payments made for the year (enter none if there were none).') : rounded(known(input.payments.reduce((t, p) => t + p.cents, 0), input.payments));
  lines['35'] = derive([lines['31'], lines['33']], (tax, paid) => Math.max(0, tax - paid));
  lines['36'] = derive([lines['31'], lines['33']], (tax, paid) => Math.max(0, paid - tax));
  if ((lines['35'].cents ?? 0) >= 50_000) problems.push('Tax of $500 or more normally needs estimated payments during the year, so line 34 may carry a penalty.');

  const balanceSheet: Form1120['balanceSheet'] = {};
  for (const code of BALANCE_LINES) {
    const here = accounts.filter((a) => a.line === code);
    const side = (pick: (a: AccountActivity) => number): Figure =>
      rounded(
        known(
          here.reduce((t, a) => t + pick(a), 0),
          here.map((a) => ({ kind: 'journal', id: a.accountId, cents: pick(a), label: `${a.number} ${a.name}` })),
        ),
      );
    balanceSheet[code] = { opening: side((a) => a.opening), closing: side((a) => a.closing) };
  }
  const bookNet = known(active.reduce((t, a) => t + (a.type === 'REVENUE' ? flow(a) : -flow(a)), 0));
  const total = (codes: readonly string[], when: 'opening' | 'closing'): Figure =>
    balanceGaps.length ? missing(...balanceGaps) : sum(...codes.map((c) => balanceSheet[c][when]));
  const assets = BALANCE_LINES.filter((l) => ASSET_LINES.has(l));
  const claims = BALANCE_LINES.filter((l) => !ASSET_LINES.has(l));
  balanceSheet['L15'] = { opening: total(assets, 'opening'), closing: total(assets, 'closing') };
  balanceSheet['L28'] = { opening: total(claims, 'opening'), closing: total(claims, 'closing') };
  for (const when of ['opening', 'closing'] as const) {
    const [a, c] = [balanceSheet['L15'][when].cents, balanceSheet['L28'][when].cents];
    if (a !== null && c !== null && Math.abs(a - c) > BALANCE_LINES.length * 100) problems.push(`The ${when} balance sheet does not balance: ${(a - c) / 100} apart.`);
  }

  const receipts = sum(lines['1a'], lines['4'], lines['5'], lines['6'], lines['7'], lines['8'], lines['9'], lines['10']);
  const closingAssets = balanceSheet['L15'].closing;
  const balanceSheetRequired =
    receipts.cents === null || closingAssets.cents === null ? null : receipts.cents >= rules.scheduleLExemptUnder || closingAssets.cents >= rules.scheduleLExemptUnder;

  const m1: Record<string, Figure> = {
    '1': rounded(bookNet),
    '2': rounded(line('federal-income-tax')),
    '3': known(0),
    '4': known(0),
    '5a': derive([bookDepreciation, lines['20']], (book, tax) => Math.max(0, book - tax)),
    '5b': derive([contributions, lines['19']], (gifts, allowed) => Math.max(0, gifts - allowed)),
    '5c': rounded(derive([meals], (m) => m - Math.round(m / 2))),
    '5-other': rounded(line('not-deductible')),
    '7': rounded(line('tax-exempt-income')),
    '8a': derive([bookDepreciation, lines['20']], (book, tax) => Math.max(0, tax - book)),
    '8b': known(0),
  };
  m1['6'] = sum(m1['1'], m1['2'], m1['3'], m1['4'], m1['5a'], m1['5b'], m1['5c'], m1['5-other']);
  m1['9'] = sum(m1['7'], m1['8a'], m1['8b']);
  m1['10'] = minus(m1['6'], m1['9']);
  const drift = minus(m1['10'], lines['28']);
  if (drift.cents !== null && Math.abs(drift.cents) > 2_500) problems.push(`Schedule M-1 does not tie to line 28: ${drift.cents / 100} apart.`);

  const m2: Record<string, Figure> = {
    '1': balanceSheet['L25'].opening,
    '2': rounded(bookNet),
    '8': balanceSheet['L25'].closing,
  };
  const unexplained = derive([m2['1'], m2['2'], m2['8']], (open, net, close) => close - open - net);
  if (unexplained.cents) problems.push(`Retained earnings moved by ${unexplained.cents / 100} more than the year's profit. Schedule M-2 needs to say why, such as dividends.`);

  return {
    year: rules.year,
    dueDate: rules.due.form1120,
    lines,
    balanceSheet,
    balanceSheetRequired,
    reconciliation: m1,
    retainedEarnings: m2,
    unmapped,
    problems,
  };
}

export interface NorthCarolinaEstimate {
  dueDate: string;
  apportioned: Figure;
  incomeTax: Figure;
  franchiseTax: Figure;
  total: Figure;
}

export function estimateNorthCarolina(
  input: { federalLine28: Figure; adjustments: Figure | null; shareInState: number | null; netWorth: Figure | null },
  rules: YearRules,
): NorthCarolinaEstimate {
  const adjustments = input.adjustments ?? missing('North Carolina additions and deductions (enter zero if there are none).');
  const share = input.shareInState;
  const apportioned = share === null ? missing('The share of sales made in North Carolina.') : derive([input.federalLine28, adjustments], (income, adj) => mulRate(income + adj, share));
  const incomeTax = rounded(derive([apportioned], (income) => mulRate(Math.max(0, income), rules.ncCorporateRate)));
  const worth = input.netWorth ?? missing('Net worth at year end for the franchise tax.');
  const franchiseTax =
    share === null
      ? missing('The share of sales made in North Carolina.')
      : rounded(
          derive([worth], (w) => {
            const base = mulRate(Math.max(0, w), share);
            const million = 100_000_000;
            const first = Math.min(rules.ncFranchiseFirstMillionCap, mulRate(Math.min(base, million), rules.ncFranchisePerThousand / 100_000));
            const rest = mulRate(Math.max(0, base - million), rules.ncFranchisePerThousand / 100_000);
            return Math.max(rules.ncFranchiseMinimum, first + rest);
          }),
        );
  return { dueDate: rules.due.ncCorporate, apportioned, incomeTax, franchiseTax, total: sum(incomeTax, franchiseTax) };
}
