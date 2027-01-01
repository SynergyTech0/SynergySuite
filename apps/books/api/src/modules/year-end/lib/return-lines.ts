import type { ReturnLine } from '../../efile/lib/form-1120';

export type LineAccount = { number: string; name: string; type: string; subtype?: string | null };
export type LineGuess = { line: ReturnLine; sure: 'high' | 'medium'; why: string };

type Rule = [RegExp, ReturnLine, LineGuess['sure'], string];

const INCOME: Rule[] = [
  [/\binterest\b/, '5', 'high', 'Interest the company earned'],
  [/\bdividends?\b/, '4', 'high', 'Dividends the company received'],
  [/\brent(al)?\b/, '6', 'high', 'Rent the company received'],
  [/\broyalt/, '7', 'high', 'Royalties the company received'],
  [/\b(returns|allowances|discounts given|sales discounts)\b/, '1b', 'high', 'Money given back on sales'],
  [/\bgains?\b.*\b(sale|asset|dispos)|\b(sale|dispos)\w*\b.*\bassets?\b/, '9', 'medium', 'Gain from selling business property'],
  [/\b(other|misc\w*|refunds?|reimburs\w*)\b/, '10', 'medium', 'Income that isn’t sales'],
  [/./, '1a', 'high', 'Sales'],
];

const COSTS: Rule[] = [
  [/\b(non|not)[ -]?deductible\b|penalt|\bfines?\b|political|lobby/, 'not-deductible', 'high', 'The law doesn’t allow this deduction'],
  [/\bfederal\b.*\bincome tax\b|^income tax(es)?( expense)?$/, 'federal-income-tax', 'high', 'Federal income tax isn’t deductible'],
  [/\bmeals?\b/, 'meals-50', 'high', 'Business meals count at half'],
  [/\btravel\b/, '26', 'medium', 'Travel counts in full. Move any meals to their own account first, since they count at half'],
  [/\bentertainment\b|\bclubs?\b/, 'not-deductible', 'medium', 'Entertainment isn’t deductible'],
  [/\bofficers?\b.*\b(comp\w*|salar\w*|pay|wages?)\b|\bcompensation of officers\b/, '12', 'high', 'Officers’ pay has its own line'],
  [/\b(merchant|card|payment) processing\b|\bprocessing fees?\b/, '26', 'medium', 'Card fees usually go with other deductions'],
  [/\bcost of (goods|sales)\b|\bcogs\b|\binventory\b|\bfreight[ -]in\b|\bdirect (labor|materials)\b|\bpurchases\b/, '2', 'medium', 'Cost of what was sold, on Form 1125-A'],
  [/\b(taxes?|licen[sc]es?|permits?)\b/, '17', 'high', 'Taxes and licenses, payroll taxes included'],
  [/\b(401|pension|profit[ -]sharing|retirement)\b|\b401\(?k/, '23', 'high', 'Retirement plan cost'],
  [/\bbenefits?\b|\bhealth insurance\b/, '24', 'high', 'Employee benefits'],
  [/\bcontract\w*|\bfreelanc\w*|\bprofessional\b|\blegal\b|\baccounting\b/, '26', 'high', 'Contractors and professionals go with other deductions'],
  [/\b(wages?|salar(y|ies)|payroll|bonus(es)?)\b/, '13', 'high', 'Employees’ pay'],
  [/\b(repairs?|maintenance)\b/, '14', 'high', 'Repairs'],
  [/\bbad debts?\b|\buncollect/, '15', 'high', 'Bad debts'],
  [/\b(rent|lease)\b/, '16', 'high', 'Rent'],
  [/\binterest\b|\bfinance charges?\b/, '18', 'high', 'Interest'],
  [/\b(charit\w*|donations?)\b/, '19', 'high', 'Charitable gifts, limited by income'],
  [/\bdepreciation\b/, '20', 'high', 'Depreciation, from Form 4562'],
  [/\b(advertis\w*|marketing)\b/, '22', 'high', 'Advertising'],
  [/./, '26', 'high', 'Ordinary costs without a line of their own'],
];

const ASSETS: Rule[] = [
  [/\baccumulated depreciation\b/, 'L10b', 'high', 'Depreciation taken so far'],
  [/\baccumulated amortization\b/, 'L13b', 'high', 'Amortization taken so far'],
  [/\ballowance\b.*\b(doubtful|bad)\b/, 'L2b', 'high', 'Allowance for bad debts'],
  [/\b(due from|loans? to|receivable from)\b.*\b(owner|shareholder|officer|member)s?\b|\b(owner|shareholder|officer)s?\b.*\b(loan|receivable)\b/, 'L7', 'high', 'Loan to a shareholder'],
  [/\b(receivables?|a\/r)\b/, 'L2a', 'high', 'Owed by customers'],
  [/\binventory\b/, 'L3', 'high', 'Inventory'],
  [/\b(cash|checking|savings|bank|undeposited|clearing|paypal|stripe|petty|money market)\b/, 'L1', 'high', 'Cash'],
  [/\b(prepaid|deposits? paid|other current)\b/, 'L6', 'high', 'Other current assets'],
  [/\bland\b/, 'L12', 'medium', 'Land'],
  [/\b(intangible|goodwill|patent|trademark|copyright|capitalized software|software development)\w*\b/, 'L13a', 'high', 'Intangible assets'],
  [/\b(equipment|furniture|fixtures?|computers?|vehicles?|buildings?|leasehold|machinery|hardware)\b/, 'L10a', 'high', 'Equipment and buildings'],
  [/\binvestments?\b/, 'L9', 'high', 'Investments'],
  [/./, 'L14', 'medium', 'Other assets'],
];

const DEBTS: Rule[] = [
  [/\b(owner|shareholder|officer|member|founder)s?\b/, 'L19', 'high', 'Loan from a shareholder'],
  [/\b(accounts payable|a\/p|trade payables?)\b/, 'L16', 'high', 'Owed to suppliers'],
  [/\b(long[ -]term|mortgage)\b/, 'L20', 'medium', 'Due in more than a year. Pick line 17 if it’s due sooner'],
  [/\b(loans?|notes? payable|line of credit)\b/, 'L17', 'medium', 'Due within a year. Pick line 20 if it’s due later'],
  [/./, 'L18', 'high', 'Other short-term debts'],
];

const OWNERSHIP: Rule[] = [
  [/\bpreferred\b/, 'L22a', 'high', 'Preferred stock'],
  [/\btreasury\b/, 'L27', 'high', 'The company’s own shares'],
  [/\b(common stock|capital stock|share capital)\b/, 'L22b', 'high', 'Common stock'],
  [/\b(draws?|drawing|distributions?|dividends?)\b/, 'L25', 'medium', 'Money taken out lowers retained earnings'],
  [/\b(paid[ -]in|contributions?|contributed|investment|owner'?s? (capital|equity)|capital)\b/, 'L23', 'high', 'Money put in by the owner'],
  [/\bretained\b|\bnet income\b|\bearnings\b/, 'L25', 'high', 'Retained earnings'],
  [/./, 'L25', 'medium', 'Retained earnings'],
];

const BY_TYPE: Record<string, Rule[]> = { REVENUE: INCOME, EXPENSE: COSTS, ASSET: ASSETS, LIABILITY: DEBTS, EQUITY: OWNERSHIP };

export function guessReturnLine(account: LineAccount): LineGuess | null {
  const name = account.name.toLowerCase();
  const rule = BY_TYPE[account.type]?.find(([words]) => words.test(name));
  return rule ? { line: rule[1], sure: rule[2], why: rule[3] } : null;
}
