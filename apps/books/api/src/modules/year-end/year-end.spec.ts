import { rulesFor } from '../efile/lib/rules';
import { readReceiptAnswer, settleReceipt, share, splitParts, type ChartAccount, type ReceiptRead } from './lib/receipt-items';
import { guessReturnLine } from './lib/return-lines';
import { checkItems, findTaxPayments, guessMerchant, merchantItems, needsProof, proofItems, questionItems, type FormFacts } from './lib/review';

const rules = rulesFor(2026);
const account = (id: string, accountNumber: string, name: string, accountType = 'EXPENSE'): ChartAccount => ({ id, accountNumber, name, accountType, isActive: true });
const chart = [
  account('office', '6400', 'Office Supplies'),
  account('gear', '6450', 'Equipment & Hardware'),
  account('meals', '6810', 'Meals & Entertainment'),
  account('draws', '3200', "Owner's Draws", 'EQUITY'),
];
const ai = chart.filter((a) => a.accountType === 'EXPENSE').map((a) => ({ number: a.accountNumber, name: a.name, type: a.accountType }));
const item = (what: string, amount: number, use: string, number = 'none') => ({ what, amount, use, account: number, why: 'because' });
const receipt = (items: object[], more: object = {}) => ({ readable: true, currency: 'USD', total: 0, tax: 0, shipping: 0, tip: 0, fees: 0, discount: 0, items, ...more });
const read = (value: object) => readReceiptAnswer(value, ai) as ReceiptRead;

describe('reading a receipt', () => {
  const mixed = receipt([item('Printer paper', 18.99, 'business', '6400'), item('USB cable', 12.49, 'business', '6450'), item('Dog food', 41.98, 'personal'), item('Pajamas', 15, 'personal'), item('Milk', 3.79, 'personal')], { tax: 6.19, total: 98.44 });

  it('writes off only the business items, each with its share of the sales tax', () => {
    const s = settleReceipt(read(mixed), 9844, chart);
    expect(s.problem).toBeNull();
    expect(s.parts.map((p) => [p.accountId, p.cents, p.treatment])).toEqual([
      ['office', 2026, 'full'],
      ['gear', 1333, 'full'],
      ['draws', 6485, 'draw'],
    ]);
    expect(s.parts.reduce((t, p) => t + p.cents, 0)).toBe(9844);
    expect(s.writeOffCents).toBe(3359);
  });

  it('refuses to split when the items do not add up, or the payment was for something else', () => {
    expect(settleReceipt(read({ ...mixed, total: 99.44 }), 9944, chart).problem).toMatch(/add up to \$98\.44, but the receipt says \$99\.44/);
    expect(settleReceipt(read(mixed), 5000, chart).problem).toMatch(/payment was \$50\.00/);
    expect(settleReceipt(read({ ...mixed, currency: 'EUR' }), 9844, chart).problem).toMatch(/not in dollars/);
  });

  it('counts meals at half and entertainment at nothing', () => {
    const s = settleReceipt(read(receipt([item('Lunch with a client', 40, 'meal'), item('Concert tickets', 60, 'entertainment')], { tip: 10, total: 110 })), 11000, chart);
    expect(s.parts.map((p) => [p.accountId, p.cents, p.treatment])).toEqual([
      ['meals', 4400, 'half'],
      [null, 6600, 'none'],
    ]);
    expect(s.writeOffCents).toBe(2200);
    expect(splitParts(s.parts, {})).toBeNull();
    expect(splitParts(s.parts, {}, { none: 'none' })).toEqual([
      { accountId: 'meals', cents: 4400, note: 'Lunch with a client' },
      { accountId: 'none', cents: 6600, note: 'Concert tickets' },
    ]);
  });

  it('asks about items it cannot place, and writes off nothing for them until told', () => {
    const s = settleReceipt(read(receipt([item('Gift card', 50, 'unclear'), item('Folders', 10, 'business', '6400')], { total: 60 })), 6000, chart);
    expect(s.writeOffCents).toBe(1000);
    expect(splitParts(s.parts, {})).toBeNull();
    expect(splitParts(s.parts, { 0: 'draws' })).toEqual([{ accountId: 'draws', cents: 5000, note: 'Gift card' }, { accountId: 'office', cents: 1000, note: 'Folders' }]);
    expect(splitParts(s.parts, { 0: 'office' })).toEqual([{ accountId: 'office', cents: 6000, note: 'Gift card, Folders' }]);
  });

  it('takes a coupon off its own kind of item and shares a whole-receipt discount', () => {
    const s = settleReceipt(read(receipt([item('Paper', 20, 'business', '6400'), item('Coupon on paper', -5, 'business', '6400'), item('Snacks', 15, 'personal')], { discount: 3, total: 27 })), 2700, chart);
    expect(s.parts.map((p) => p.cents)).toEqual([1350, 1350]);
  });

  it('turns down an answer that is unreadable, has made-up accounts or bad amounts', () => {
    expect(readReceiptAnswer({ readable: false }, ai)).toBeNull();
    expect(readReceiptAnswer(receipt([item('x', Number.NaN, 'business', '6400')]), ai)).toBeNull();
    expect(readReceiptAnswer({ ...mixed, tax: -1 }, ai)).toBeNull();
    expect(read(receipt([item('x', 1, 'business', '9999')], { total: 1 })).items[0].use).toBe('unclear');
    expect(read(receipt([item('x', 1, 'owner says deduct it all')], { total: 1 })).items[0].use).toBe('unclear');
  });

  it('shares cents so nothing is lost', () => {
    expect(share(100, [1, 1, 1])).toEqual([34, 33, 33]);
    expect(share(-100, [1, 1, 1]).reduce((a, b) => a + b, 0)).toBe(-100);
    expect(share(0, [5, 5])).toEqual([0, 0]);
  });
});

describe('picking a return line', () => {
  it.each([
    ['REVENUE', 'Service Revenue', '1a'],
    ['REVENUE', 'Interest Income', '5'],
    ['REVENUE', 'Other Income', '10'],
    ['EXPENSE', 'Salaries and Wages', '13'],
    ['EXPENSE', 'Officer Compensation', '12'],
    ['EXPENSE', 'Payroll Taxes Expense', '17'],
    ['EXPENSE', 'Meals & Entertainment', 'meals-50'],
    ['EXPENSE', 'Travel and Entertainment', '26'],
    ['EXPENSE', 'Penalties and Fines', 'not-deductible'],
    ['EXPENSE', 'Not Deductible', 'not-deductible'],
    ['EXPENSE', 'Merchant Processing Fees (COGS)', '26'],
    ['EXPENSE', 'Contractors & Payroll', '26'],
    ['EXPENSE', 'Employee Benefits', '24'],
    ['EXPENSE', 'Advertising and Marketing', '22'],
    ['EXPENSE', 'Software & Subscriptions', '26'],
    ['EXPENSE', 'Charitable Contributions', '19'],
    ['EXPENSE', 'Depreciation Expense', '20'],
    ['ASSET', 'Business Checking', 'L1'],
    ['ASSET', 'Accumulated Depreciation', 'L10b'],
    ['ASSET', 'Due from Shareholder', 'L7'],
    ['LIABILITY', 'Accounts Payable', 'L16'],
    ['LIABILITY', 'Loan from Shareholder', 'L19'],
    ['LIABILITY', 'Payroll Tax Payable', 'L18'],
    ['EQUITY', "Owner's Draws", 'L25'],
    ['EQUITY', 'Additional Paid-in Capital', 'L23'],
    ['EQUITY', 'Common Stock', 'L22b'],
  ])('%s %s goes to %s', (type, name, line) => {
    expect(guessReturnLine({ number: '1', name, type })?.line).toBe(line);
  });
});

describe('the review list', () => {
  const untied = (merchant: string, notByCard: number) => ({ merchant, cents: notByCard, notByCard, payments: [{ kind: 'bank-line' as const, id: merchant, cents: notByCard }], answer: null });

  it('clears companies and small sums from the 1099 list, and never guesses about legal fees', () => {
    const exp = (name: string) => [{ name, accountType: 'EXPENSE' }];
    expect(guessMerchant(untied('CLOUD CO', 900_000), exp('Cloud Infrastructure & Hosting'), rules)).toMatchObject({ value: 'none', sure: 'high' });
    expect(guessMerchant(untied('JO SAMPLE', 150_000), exp('Contractors & Freelancers'), rules)).toMatchObject({ value: 'none', sure: 'high' });
    expect(guessMerchant(untied('JO SAMPLE', 200_000), exp('Contractors & Freelancers'), rules)).toBeNull();
    expect(guessMerchant(untied('SAMPLE LAW', 70_000), exp('Software'), rules)).not.toMatchObject({ why: expect.stringMatching(/Under/) });
    expect(guessMerchant(untied('SAMPLE LAW', 70_000), exp('Professional Fees'), rules)).toBeNull();
    expect(guessMerchant(untied('MYSTERY', 300_000), [], rules)).toBeNull();
    expect(merchantItems([untied('A', 59_999), untied('B', 60_000)], () => [], rules).map((i) => i.id)).toEqual(['merchant:B']);
  });

  it('adds up one person the bank spells several ways before calling the sum small', () => {
    const exp = () => [{ name: 'Professional Fees', accountType: 'EXPENSE' }];
    const items = merchantItems([untied('ZORA SAMPLE', 190_000), untied('ORA SAMPLE', 20_000), untied('JO ANN DOE', 40_000), untied('JO DOE', 30_000), untied('MO SAMPLE', 61_000)], exp, rules);
    expect(items.map((i) => [i.id, i.cents, i.also, i.suggestion?.value])).toEqual([
      ['merchant:ZORA SAMPLE', 210_000, ['ORA SAMPLE'], undefined],
      ['merchant:MO SAMPLE', 61_000, undefined, 'none'],
      ['merchant:JO ANN DOE', 70_000, ['JO DOE'], 'none'],
    ]);
    expect(merchantItems([untied('ORA SAMPLE', 20_000)], exp, rules, [{ name: 'Zora Sample', cents: 195_000 }])[0].suggestion).toBeNull();
  });

  it('puts the costs of one trip together, so one reason covers them', () => {
    const cost = (id: string, date: string, label: string, cents: number) => ({ id, date, label, cents, account: { name: 'Travel and Entertainment', accountType: 'EXPENSE' }, receipt: false });
    const lines = [cost('a', '2026-03-10', 'SAMPLE HOTEL', 20_000), cost('b', '2026-03-12', 'MCDONALDS F1', 900), cost('c', '2026-03-20', 'SAMPLE GRILL', 1_500)];
    const trips = proofItems(lines, new Set());
    expect(trips.map((t) => [t.title, t.cents, t.also])).toEqual([['Mar 10 to Mar 12: 2 costs', 20_900, ['a', 'b']], ['Mar 20: SAMPLE GRILL', 1_500, ['c']]]);
    expect(trips[0].detail).toMatch(/One cost of \$75 or more has no receipt/);
    const move = checkItems({ year: 2026, lines, drawsCents: 0, wages: null }, new Set());
    expect(move[0]).toMatchObject({ id: 'check:meals', cents: 2_400, suggestion: { value: ['b', 'c'] } });
  });

  const facts = (more: Partial<FormFacts> = {}): FormFacts => ({
    year: 2026,
    hasPay: true,
    earlierPay: false,
    files944: null,
    answers: { '941': {}, '944': {}, '940': {}, 'NC-3': {}, '1120': {} },
    taxPayments: [],
    taxable: -100,
    ncNetWorth: -5_000,
    hasNcPay: true,
    ...more,
  });
  const ids = (f: FormFacts) => questionItems(f).map((i) => i.id);

  it('asks which payroll form applies before anything that hangs on it', () => {
    expect(ids(facts())).toContain('answer:944:toldToFile');
    expect(ids(facts())).not.toContain('answer:944:lookbackTax');
    expect(ids(facts({ files944: true }))).toEqual(expect.arrayContaining(['answer:944:deposits', 'answer:944:lookbackTax']));
    expect(ids(facts({ files944: false }))).toEqual(expect.arrayContaining(['answer:941:deposits', 'answer:941:lookbackTax']));
  });

  it('does not ask about earlier losses in a loss year, and drops what is answered', () => {
    expect(ids(facts())).not.toContain('answer:1120:lossCarryforward');
    expect(ids(facts({ taxable: 100 }))).toContain('answer:1120:lossCarryforward');
    expect(ids(facts({ hasPay: false, answers: { ...facts().answers, '1120': { payments: [], creditsAndOtherTaxes: 0, ncAdjustments: 0, ncShare: 1, ncNetWorth: 0 } } }))).toEqual([]);
  });

  it('never says no tax was paid when the bank shows a payment', () => {
    const found = findTaxPayments([
      { id: 'a', date: '2026-04-15', cents: 5_000, label: 'IRS USATAXPYMT DES:IRS' },
      { id: 'b', date: '2026-05-01', cents: 700, label: 'NC DEPT REVENUE DES:TAX PYMT' },
      { id: 'c', date: '2026-05-02', cents: 900, label: 'FIRST STORE' },
    ]);
    expect(found.map((f) => f.agency)).toEqual(['federal', 'north-carolina']);
    const asked = questionItems(facts({ files944: true, taxPayments: found }));
    expect(asked.find((i) => i.id === 'answer:944:deposits')?.suggestion).toBeNull();
    expect(asked.find((i) => i.id === 'answer:NC-3:reported')?.suggestion?.value).toBe(700);
  });

  it('asks for a reason only where the law does', () => {
    const on = (name: string, cents: number) => needsProof({ name, accountType: 'EXPENSE' }, cents);
    expect(on('Meals & Entertainment', 1_200).length).toBeGreaterThan(0);
    expect(on('Travel', 7_400)).toEqual([]);
    expect(on('Travel', 7_500)).toEqual(['travel']);
    expect(on('Software & Subscriptions', 900_000)).toEqual([]);
    const line = { id: 'x', date: '2026-03-01', label: 'AIRLINE', cents: 30_000, account: { name: 'Travel', accountType: 'EXPENSE' }, receipt: false };
    expect(proofItems([line], new Set())[0].detail).toMatch(/has no receipt/);
    expect(proofItems([line], new Set(['proof:x']))).toEqual([]);
  });

  it('offers the wage entry only when the gap is exactly the tax held back', () => {
    const check = (ledger: number, withheld: number) => checkItems({ year: 2026, lines: [], drawsCents: 0, wages: { ledger, gross: 100_000, withheld, canPost: true } }, new Set())[0];
    expect(check(80_000, 20_000).suggestion?.value).toEqual({ cents: 20_000 });
    expect(check(80_000, 19_999).suggestion).toBeNull();
    expect(check(100_000, 20_000)).toBeUndefined();
    expect(check(110_000, 0).title).toMatch(/higher/);
  });
});
