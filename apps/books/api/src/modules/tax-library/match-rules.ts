export type AccountLike = { name: string; accountType: string; accountSubtype?: string | null };

const EXPENSE: [string, RegExp][] = [
  ['payroll_tax', /payroll\b.*\btax|tax\b.*\bpayroll|\bfica\b|unemployment/],
  ['wages', /\bwages?\b|salar|officer comp|\bpayroll\b(?!.*\btax)|\bbonus(es)?\b/],
  ['contractors', /contractor|contract labor|freelanc|professional fees/],
  ['benefits', /benefit|health insurance|retirement|\b401/],
  ['reimbursements', /reimburs|home office/],
  ['software_dev', /research|development|\br ?& ?d\b|hosting|\bcloud\b|\bai\b|software/],
  ['startup', /start-?up|organi[sz]ation(al)? costs?|incorporation/],
  ['travel', /travel|airfare|lodging|hotel/],
  ['meals', /\bmeals?\b|\bfood\b|dining|entertainment/],
  ['entertainment', /entertainment|\bclubs?\b|\bdues\b/],
  ['vehicle', /vehicle|\bfuel\b|\bautos?\b|automobile|mileage|parking/],
  ['gifts', /\bgifts?\b(?!.*charit)/],
  ['charity', /charit|donation/],
  ['equipment', /equipment|hardware|computers?\b|furniture|fixtures?\b|depreciation|amortization/],
  ['repairs', /repairs?\b|maintenance/],
  ['rent', /\brent\b|\blease\b|cowork/],
  ['advertising', /advertis|marketing/],
  ['interest', /\binterest\b|\bloan\b|finance charge/],
  ['penalties', /penalt|\bfines?\b/],
  ['taxes', /^(?!.*payroll).*(\btax(es)?\b|licen[sc]es?\b|permits?\b)/],
  ['bad_debt', /bad debt|uncollectible/],
  ['cogs', /cost of goods|purchases|freight in|inventory|direct labor|materials/],
  ['personal', /\bpersonal\b/],
];
const ALSO_GENERAL = /software|hosting|\bcloud\b|\bai\b|\bdues\b|professional fees/;
const DRAW = /\bdraws?\b|drawing|distribution|\bpersonal\b/;

export function matchRules(account: AccountLike): string[] {
  const name = account.name.toLowerCase();
  switch (account.accountType) {
    case 'REVENUE':
      return ['income'];
    case 'EQUITY':
      return DRAW.test(name) ? ['personal'] : [];
    case 'LIABILITY':
      return /payroll/.test(name) ? ['payroll_tax'] : [];
    case 'ASSET':
      return account.accountSubtype === 'FIXED_ASSET' ? ['equipment'] : /prepaid/.test(name) ? ['general'] : [];
    case 'EXPENSE': {
      const keys = EXPENSE.filter(([, words]) => words.test(name)).map(([key]) => key);
      if (ALSO_GENERAL.test(name)) keys.unshift('general');
      return keys.length ? keys.slice(0, 3) : ['general'];
    }
    default:
      return [];
  }
}
