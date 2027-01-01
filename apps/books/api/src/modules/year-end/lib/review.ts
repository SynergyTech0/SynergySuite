import { createHash } from 'node:crypto';
import type { PayeeDecision } from '../../efile/lib/form-1099';
import type { UntiedMerchant } from '../../efile/lib/filings';
import type { YearRules } from '../../efile/lib/rules';
import { matchRules } from '../../tax-library/match-rules';

export type ItemKind = 'bank' | 'receipt' | 'merchant' | 'payee' | 'account-line' | 'answer' | 'proof' | 'check' | 'setup';
export type SectionKey = 'bank' | 'receipts' | 'contractors' | 'questions' | 'return-lines' | 'proof' | 'checks';

export type Ask =
  | { type: 'account' }
  | { type: 'choice'; options: { value: string; label: string }[] }
  | { type: 'money' }
  | { type: 'percent' }
  | { type: 'text'; label: string }
  | { type: 'parts'; parts: { label: string; cents: number; counts: string; accountId: string | null; items: string[] }[] };

export type ReviewItem = {
  id: string;
  kind: ItemKind;
  title: string;
  detail?: string;
  cents?: number;
  ruleKeys?: string[];
  suggestion: { label: string; value: unknown; sure: 'high' | 'medium'; why?: string } | null;
  ask?: Ask;
  link?: { label: string; to: string };
  copy?: { label: string; text: string };
  lines?: { id?: string; label: string; cents: number; note?: string }[];
  also?: string[];
  seal: string;
};

export type Section = { key: SectionKey; title: string; note: string; items: ReviewItem[] };

export const seal = (value: unknown): string => createHash('sha256').update(JSON.stringify(value ?? null)).digest('hex').slice(0, 16);

export const sealed = (item: Omit<ReviewItem, 'seal'>): ReviewItem => ({ ...item, seal: seal(item.suggestion?.value) });

export const dollars = (cents: number): string => `$${(Math.abs(cents) / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

const count = (n: number, one: string, many = `${one}s`): string => `${n} ${n === 1 ? one : many}`;

export type PaidAccount = { name: string; accountType: string };

const GOODS = /\b(software|subscriptions?|hosting|cloud|infrastructure|data services|domains?|website|office|supplies|postage|shipping|equipment|hardware|phone|telephone|internet|utilit\w*|insurance|tax(es)?|licen[sc]es?|bank|merchant|processing|interest|travel|meals?|entertainment|vehicle|fuel|dues|memberships?)\b/i;
const WORK = /\b(contract\w*|freelanc\w*|professional|consult\w*|legal|accounting|rent|lease|commissions?)\b/i;
const LEGAL = /\b(legal|attorney|law)\b/i;

export function guessMerchant(u: { merchant: string; notByCard: number }, accounts: PaidAccount[], rules: YearRules): ReviewItem['suggestion'] {
  const names = accounts.map((a) => a.name);
  const legal = LEGAL.test(u.merchant) || names.some((n) => LEGAL.test(n));
  if (!legal && u.notByCard < rules.nonemployeeMinimum) return { label: 'No 1099', value: 'none', sure: 'high', why: `Under the ${dollars(rules.nonemployeeMinimum)} a year that needs a form` };
  if (names.length && names.every((n) => GOODS.test(n) && !WORK.test(n))) return { label: 'No 1099', value: 'none', sure: 'high', why: `Booked as ${names.join(' and ')}, which isn’t contract work` };
  return null;
}

export const MERCHANT_OPTIONS = [
  { value: 'contractor', label: 'Yes, in the U.S.: needs a W-9' },
  { value: 'abroad', label: 'Yes, from abroad: needs a W-8BEN' },
  { value: 'none', label: 'No 1099' },
];

export function samePerson(a: string, b: string): boolean {
  const [x, y] = [a, b].map((n) => n.toUpperCase().replace(/[^A-Z ]/g, ' ').split(/\s+/).filter(Boolean));
  if (x.length < 2 || y.length < 2 || x[x.length - 1] !== y[y.length - 1]) return false;
  const [short, long] = x[0].length <= y[0].length ? [x[0], y[0]] : [y[0], x[0]];
  return short === long || (short.length >= 3 && long.length - short.length <= 2 && long.endsWith(short));
}

export function merchantItems(untied: UntiedMerchant[], accounts: (u: UntiedMerchant) => PaidAccount[], rules: YearRules, known: { name: string; cents: number }[] = []): ReviewItem[] {
  const groups: UntiedMerchant[][] = [];
  for (const u of untied.filter((x) => !x.answer && x.notByCard > 0).sort((a, b) => b.notByCard - a.notByCard)) {
    const group = groups.find((g) => g.some((x) => samePerson(x.merchant, u.merchant)));
    if (group) group.push(u);
    else groups.push([u]);
  }
  return groups.flatMap((group) => {
    const [first, ...others] = group;
    const cents = group.reduce((t, u) => t + u.notByCard, 0);
    const elsewhere = known.find((k) => samePerson(k.name, first.merchant));
    if (cents + (elsewhere?.cents ?? 0) < rules.attorneyProceedsMinimum) return [];
    const paid = [...new Map(group.flatMap(accounts).map((a) => [a.name, a])).values()];
    const payments = group.reduce((t, u) => t + u.payments.length, 0);
    const names = paid.map((a) => a.name).join(' and ');
    return [
      sealed({
        id: `merchant:${first.merchant}`,
        kind: 'merchant',
        title: `Was ${first.merchant} a contractor?`,
        detail: [
          `${count(payments, 'payment')} not made by card${names ? `, booked as ${names}` : ''}.`,
          others.length ? `The bank also spells the name ${others.map((o) => o.merchant).join(', ')}.` : '',
          elsewhere ? `You already have a vendor named ${elsewhere.name}.` : '',
        ]
          .filter(Boolean)
          .join(' '),
        cents,
        ruleKeys: ['contractors'],
        suggestion: guessMerchant({ merchant: first.merchant, notByCard: cents + (elsewhere?.cents ?? 0) }, paid, rules),
        ask: { type: 'choice', options: MERCHANT_OPTIONS },
        ...(others.length && { also: others.map((o) => o.merchant) }),
      }),
    ];
  });
}

export const w9Request = (name: string, company: string, year: number): string =>
  `Hi ${name},\n\nCould you send me a filled-in Form W-9? I need it to finish the ${year} tax forms for the work you did for ${company}. The blank form is on the IRS site under "Form W-9".\n\nPlease don't put your tax number in the body of an email. If you'd rather give it to me by phone, tell me a good time to call.\n\nThank you`;

export const w8Request = (name: string, company: string, year: number): string =>
  `Hi ${name},\n\nCould you send me a signed Form W-8BEN? I need it on file for the work you did for ${company} in ${year} from outside the U.S. If you were paid as a company, the form is the W-8BEN-E. Both are on the IRS site.\n\nThank you`;

export function payeeItems(payees: PayeeDecision[], foreign: (vendorId: string) => boolean | null, company: string, year: number): ReviewItem[] {
  return payees
    .filter((p) => p.questions.length || (p.result === 'form-needed' && p.blockers.length))
    .map((p) => {
      const abroad = foreign(p.vendorId) === true;
      return sealed({
        id: `payee:${p.vendorId}`,
        kind: 'payee',
        title: abroad ? `${p.name}: work from abroad` : `${p.name}: W-9 details`,
        detail: [...p.questions, ...p.blockers].join(' '),
        cents: p.forms.reduce((t, f) => t + Object.values(f.boxes).reduce((s, b) => s + (b?.cents ?? 0), 0), 0) || undefined,
        ruleKeys: ['contractors'],
        suggestion: null,
        link: { label: 'Open W-9 details', to: '/tax-filings' },
        copy: abroad ? { label: 'Copy a W-8BEN request', text: w8Request(p.name, company, year) } : { label: 'Copy a W-9 request', text: w9Request(p.name, company, year) },
      });
    });
}

export type TaxPayment = { id: string; agency: 'federal' | 'north-carolina'; date: string; cents: number; label: string };

const FEDERAL = /\bIRS\b|\bEFTPS\b|\bUSATAXPYMT\b|\binternal revenue\b|\bUS TREASURY\b/i;
const CAROLINA = /\bNC ?(?:DOR|DEPT (?:OF )?REV\w*|DEPARTMENT (?:OF )?REVENUE|WITHHOLDING)\b|\bNORTH CAROLINA (?:DOR|DEP\w* (?:OF )?REV\w*)/i;

export function findTaxPayments(lines: { id: string; date: string; cents: number; label: string }[]): TaxPayment[] {
  return lines.flatMap((l) => {
    const agency = FEDERAL.test(l.label) ? ('federal' as const) : CAROLINA.test(l.label) ? ('north-carolina' as const) : null;
    return agency ? [{ ...l, agency }] : [];
  });
}

export type FormFacts = {
  year: number;
  hasPay: boolean;
  earlierPay: boolean;
  files944: boolean | null;
  answers: Record<'941' | '944' | '940' | 'NC-3' | '1120', Record<string, unknown>>;
  taxPayments: TaxPayment[];
  taxable: number | null;
  ncNetWorth: number | null;
  hasNcPay: boolean;
};

const answer = (form: string, key: string, item: Omit<ReviewItem, 'id' | 'kind' | 'seal'>): ReviewItem => sealed({ id: `answer:${form}:${key}`, kind: 'answer', ...item });

const nonePaid = (what: string, found: TaxPayment[], form: string, key: string): ReviewItem =>
  found.length
    ? answer(form, key, {
        title: `Which of these paid the ${what}?`,
        detail: `Books found ${count(found.length, 'payment')} to the IRS: ${found.map((f) => `${f.date} ${dollars(f.cents)}`).join(', ')}. Each one needs its EFTPS confirmation number.`,
        ruleKeys: ['payroll_tax'],
        suggestion: null,
        link: { label: 'Enter the payments', to: '/tax-filings' },
      })
    : answer(form, key, {
        title: `Did you pay any ${what} yet?`,
        detail: 'Books found no payment to the IRS in the bank. If you pay before you file, enter the payment first.',
        ruleKeys: ['payroll_tax'],
        suggestion: { label: 'None paid', value: [], sure: 'medium' },
        link: { label: 'Enter a payment', to: '/tax-filings' },
      });

export function questionItems(f: FormFacts): ReviewItem[] {
  const items: ReviewItem[] = [];
  const open = (form: keyof FormFacts['answers'], key: string): boolean => !(key in f.answers[form]);
  const federal = f.taxPayments.filter((p) => p.agency === 'federal');
  const state = f.taxPayments.filter((p) => p.agency === 'north-carolina');
  if (f.hasPay) {
    if (open('944', 'toldToFile')) {
      items.push(
        answer('944', 'toldToFile', {
          title: 'Did the IRS write to tell you to file Form 944 once a year?',
          detail: `If it did, ${f.year} goes on one Form 944. If not, it goes on four Forms 941.`,
          ruleKeys: ['payroll_tax'],
          suggestion: null,
          ask: { type: 'choice', options: [{ value: 'yes', label: 'Yes, I have the letter' }, { value: 'no', label: 'No letter' }] },
        }),
      );
    }
    const payrollForm = f.files944 ? '944' : '941';
    if (f.files944 !== null && open(payrollForm, 'deposits')) items.push(nonePaid(`${f.year} payroll tax`, federal, payrollForm, 'deposits'));
    if (f.files944 !== null && open(payrollForm, 'lookbackTax')) {
      items.push(
        answer(payrollForm, 'lookbackTax', {
          title: f.files944 ? `What was the total payroll tax for ${f.year - 2}?` : `What was the total payroll tax from July ${f.year - 2} through June ${f.year - 1}?`,
          detail: 'The IRS uses it to set how often you had to pay. Enter 0 if you had no payroll then.',
          ruleKeys: ['payroll_tax'],
          suggestion: f.earlierPay ? null : { label: '$0, no payroll then', value: 0, sure: 'medium', why: `Books has no wages before ${f.year}` },
          ask: { type: 'money' },
        }),
      );
    }
    if (open('940', 'stateUnemployment')) {
      items.push(
        answer('940', 'stateUnemployment', {
          title: 'Did you pay state unemployment tax in full and on time?',
          detail: 'It decides how much federal unemployment tax you owe on Form 940.',
          ruleKeys: ['payroll_tax'],
          suggestion: null,
          ask: {
            type: 'choice',
            options: [
              { value: 'paid-in-full-on-time', label: 'Yes, all of it on time' },
              { value: 'late-or-partly-excluded', label: 'Some was late or unpaid' },
              { value: 'all-excluded', label: 'None was due: all pay was exempt' },
            ],
          },
        }),
      );
    }
    if (open('940', 'deposits')) items.push(nonePaid('federal unemployment tax', federal, '940', 'deposits'));
    if (f.hasNcPay && open('NC-3', 'reported')) {
      const paid = state.reduce((t, p) => t + p.cents, 0);
      items.push(
        answer('NC-3', 'reported', {
          title: 'How much North Carolina withholding did you already report on NC-5 returns?',
          detail: state.length ? `Books found ${count(state.length, 'payment')} to North Carolina.` : 'Books found no payment to North Carolina in the bank.',
          ruleKeys: ['payroll_tax'],
          suggestion: { label: dollars(paid), value: paid, sure: 'medium' },
          ask: { type: 'money' },
        }),
      );
    }
    if (f.hasNcPay && open('NC-3', 'on1099s')) {
      items.push(answer('NC-3', 'on1099s', { title: 'Did you hold North Carolina tax back from any contractor?', detail: 'Most companies don’t.', ruleKeys: ['contractors'], suggestion: { label: '$0', value: 0, sure: 'medium' }, ask: { type: 'money' } }));
    }
  }
  if (open('1120', 'payments')) items.push(nonePaid(`${f.year} corporate income tax`, federal, '1120', 'payments'));
  if (open('1120', 'creditsAndOtherTaxes')) {
    items.push(
      answer('1120', 'creditsAndOtherTaxes', {
        title: 'Any tax credits or other taxes for the corporate return?',
        detail: 'Ask your accountant about the research credit on Form 6765 before you say none. A small company can use part of it against payroll tax.',
        ruleKeys: ['software_dev'],
        suggestion: f.taxable !== null && f.taxable <= 0 ? { label: 'None', value: 0, sure: 'medium', why: 'The company has a loss, so a credit can’t lower its income tax this year' } : null,
        ask: { type: 'money' },
      }),
    );
  }
  if (f.taxable !== null && f.taxable > 0 && open('1120', 'lossCarryforward')) {
    items.push(answer('1120', 'lossCarryforward', { title: 'What loss carries over from earlier returns?', detail: `It’s on the ${f.year - 1} Form 1120. Enter 0 if there was none.`, suggestion: null, ask: { type: 'money' } }));
  }
  if (open('1120', 'ncAdjustments')) {
    items.push(
      answer('1120', 'ncAdjustments', {
        title: 'What changes does North Carolina make to the federal income?',
        detail: 'North Carolina adds back state income tax and most of the software development deduction. Have your accountant confirm the amount.',
        ruleKeys: ['software_dev', 'taxes'],
        suggestion: null,
        ask: { type: 'money' },
      }),
    );
  }
  if (open('1120', 'ncShare')) items.push(answer('1120', 'ncShare', { title: 'What share of your sales went to customers in North Carolina?', detail: 'North Carolina only taxes that share.', suggestion: null, ask: { type: 'percent' } }));
  if (open('1120', 'ncNetWorth')) {
    items.push(
      answer('1120', 'ncNetWorth', {
        title: 'Net worth for the North Carolina franchise tax',
        detail: 'What the company owns less what it owes at year end.',
        suggestion: f.ncNetWorth === null ? null : { label: `${f.ncNetWorth < 0 ? '-' : ''}${dollars(f.ncNetWorth)}`, value: f.ncNetWorth, sure: 'medium', why: 'From your balance sheet' },
        ask: { type: 'money' },
      }),
    );
  }
  return items;
}

const NEEDS_PROOF = new Set(['meals', 'travel', 'vehicle', 'gifts', 'entertainment']);
export const PROOF_FROM = 7_500;

export function needsProof(account: { name: string; accountType: string } | null, cents: number): string[] {
  if (!account || account.accountType !== 'EXPENSE') return [];
  const keys = matchRules(account).filter((k) => NEEDS_PROOF.has(k));
  return keys.length && (cents >= PROOF_FROM || keys.includes('meals') || keys.includes('gifts')) ? keys : [];
}

export type SpendLine = { id: string; date: string; label: string; cents: number; account: { name: string; accountType: string } | null; receipt: boolean };

const DAY = 86_400_000;
const TRIP_GAP = 3;
const shortDay = (d: string): string => new Date(`${d}T00:00:00Z`).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });

export function proofItems(lines: SpendLine[], settled: Set<string>): ReviewItem[] {
  const open = lines
    .filter((l) => !settled.has(`proof:${l.id}`))
    .map((l) => ({ l, keys: needsProof(l.account, l.cents) }))
    .filter(({ keys }) => keys.length)
    .sort((a, b) => a.l.date.localeCompare(b.l.date));
  const trips: (typeof open)[] = [];
  for (const x of open) {
    const last = trips[trips.length - 1]?.at(-1);
    if (last && (Date.parse(x.l.date) - Date.parse(last.l.date)) / DAY <= TRIP_GAP) trips[trips.length - 1].push(x);
    else trips.push([x]);
  }
  return trips.map((trip) => {
    const [from, to] = [trip[0].l.date, trip[trip.length - 1].l.date];
    const missing = trip.filter(({ l }) => !l.receipt && l.cents >= PROOF_FROM).length;
    return sealed({
      id: `proof:${trip[0].l.id}`,
      kind: 'proof',
      title: `${shortDay(from)}${to === from ? '' : ` to ${shortDay(to)}`}: ${trip.length === 1 ? trip[0].l.label : `${trip.length} costs`}`,
      detail: `Where were you, who with, and what was the business?${missing ? ` ${missing === 1 ? 'One cost' : `${missing} costs`} of $75 or more ${missing === 1 ? 'has' : 'have'} no receipt.` : ''}`,
      cents: trip.reduce((t, { l }) => t + l.cents, 0),
      ruleKeys: [...new Set(trip.flatMap(({ keys }) => keys))],
      suggestion: null,
      ask: { type: 'text', label: 'Business reason' },
      lines: trip.map(({ l }) => ({ id: l.id, label: `${shortDay(l.date)} ${l.label}`, cents: l.cents, ...(!l.receipt && l.cents >= PROOF_FROM && { note: 'No receipt' }) })),
      also: trip.map(({ l }) => l.id),
      ...(missing && { link: { label: 'Add receipts', to: '/receipts' } }),
    });
  });
}

const EATERY =
  /\b(mc ?donald\w*|burger|wendy\w*|taco|checkers|chick-? ?fil|subway|jersey mike|ihop|panera|culver\w*|perkins|chipotle|bojangles|little caesars|domino\w*|papa john|popeyes|kfc|arby\w*|sonic|zaxby|cook ?out|five guys|whataburger|denny\w*|waffle|cracker barrel|applebee|olive garden|starbucks|dunkin|coffee|cafe|espresso|bakery|bagel|donut|deli|bbq|barbe\w*|grill\w*|restaurant|steak\w*|sushi|ramen|noodle|pizza|tavern|brew\w*|kitchen|diner|bistro|doordash|uber ?eats|grubhub)\b/i;

export const looksLikeMeal = (label: string): boolean => EATERY.test(label);

export function mealLines(lines: SpendLine[]): SpendLine[] {
  return lines.filter((l) => l.account?.accountType === 'EXPENSE' && /\btravel|entertainment/i.test(l.account.name) && !/\bmeals?\b/i.test(l.account.name) && looksLikeMeal(l.label));
}

export const BIG_BUY = 250_000;

export function checkItems(
  input: { year: number; lines: SpendLine[]; drawsCents: number; wages: { ledger: number; gross: number; withheld: number; canPost: boolean } | null },
  settled: Set<string>,
): ReviewItem[] {
  const items: ReviewItem[] = [];
  const { wages } = input;
  const meals = mealLines(input.lines);
  if (meals.length) {
    const cents = meals.reduce((t, l) => t + l.cents, 0);
    items.push(
      sealed({
        id: 'check:meals',
        kind: 'check',
        title: `${count(meals.length, 'meal')} booked with travel`,
        detail: 'Travel counts in full and meals at half, so they can’t share an account on the return.',
        cents,
        ruleKeys: ['meals', 'travel'],
        suggestion: { label: 'Move them to a Meals account', value: meals.map((l) => l.id), sure: 'medium' },
        lines: meals.map((l) => ({ label: `${l.date} ${l.label}`, cents: l.cents })),
      }),
    );
  }
  if (wages && Math.abs(wages.gross - wages.ledger) > 100) {
    const gap = wages.gross - wages.ledger;
    const exact = gap > 0 && gap === wages.withheld;
    items.push(
      sealed({
        id: 'check:wages',
        kind: 'check',
        title: `Wages in Books are ${dollars(gap)} ${gap > 0 ? 'lower' : 'higher'} than the paychecks`,
        detail: exact ? 'That is exactly the tax held back from pay. Adding it raises the wage deduction and shows what you still owe.' : 'Find out why before the W-2s and the corporate return go out. They have to agree.',
        cents: Math.abs(gap),
        ruleKeys: ['wages', 'payroll_tax'],
        suggestion: exact && wages.canPost ? { label: 'Add the tax held back to wages', value: { cents: gap }, sure: 'medium' } : null,
        link: { label: 'Open payroll', to: '/payroll' },
      }),
    );
  }
  if (input.drawsCents > 0) {
    items.push(
      sealed({
        id: 'check:draws',
        kind: 'check',
        title: `You took ${dollars(input.drawsCents)} out as draws in ${input.year}`,
        detail: 'Pay for work an officer does has to run through payroll. The rest is a return of your money or a dividend. Your accountant should say how much is which.',
        cents: input.drawsCents,
        ruleKeys: ['wages', 'personal'],
        suggestion: null,
        ask: { type: 'choice', options: [{ value: 'not-pay', label: 'None of it was pay' }, { value: 'accountant', label: 'My accountant is deciding' }] },
      }),
    );
  }
  for (const l of input.lines.filter((x) => x.cents >= BIG_BUY && x.account?.accountType === 'EXPENSE' && /equipment|hardware|computer|furniture|software/i.test(x.account.name))) {
    items.push(
      sealed({
        id: `check:asset:${l.id}`,
        kind: 'check',
        title: `${l.date} ${l.label}: cost or asset?`,
        detail: `Booked as ${l.account?.name}. One thing that cost more than $2,500 is usually written off over years or under section 179, not as a plain expense.`,
        cents: l.cents,
        ruleKeys: ['equipment'],
        suggestion: null,
        ask: { type: 'choice', options: [{ value: 'small', label: 'Each item was $2,500 or less, or it was a subscription' }, { value: 'asset', label: 'It was one big item: my accountant will set the write-off' }] },
      }),
    );
  }
  return items.filter((i) => !settled.has(i.id));
}
