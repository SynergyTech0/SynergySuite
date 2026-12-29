import { known, toCents, mulRate } from './figure';
import { buildForm1120, estimateNorthCarolina, type AccountActivity, type Form1120Input, type ReturnLine } from './form-1120';
import { rulesFor } from './rules';

const rules = rulesFor(2026);
const flowAccount = (number: string, type: 'REVENUE' | 'EXPENSE', line: ReturnLine | null, cents: number): AccountActivity => ({
  accountId: number,
  number,
  name: `Account ${number}`,
  type,
  line,
  opening: 0,
  closing: 0,
  entries: [{ kind: 'journal', id: `j${number}`, cents }],
});
const balance = (number: string, type: 'ASSET' | 'LIABILITY' | 'EQUITY', line: ReturnLine, opening: number, closing: number): AccountActivity => ({
  accountId: number,
  number,
  name: `Account ${number}`,
  type,
  line,
  opening,
  closing,
  entries: [],
});
const input = (accounts: AccountActivity[], over: Partial<Form1120Input> = {}): Form1120Input => ({
  accounts,
  taxDepreciation: null,
  lossCarryforward: known(0),
  specialDeductions: null,
  creditsAndOtherTaxes: known(0),
  payments: [],
  capitalTransactionsReviewed: false,
  ...over,
});

describe('Form 1120 from the ledger', () => {
  it('works a simple year and ties Schedule M-1 to line 28', () => {
    const f = buildForm1120(
      input([
        flowAccount('4000', 'REVENUE', '1a', 10_000_000),
        flowAccount('5000', 'EXPENSE', '2', 2_000_000),
        flowAccount('6000', 'EXPENSE', '26', 1_000_000),
        flowAccount('6100', 'EXPENSE', 'meals-50', 100_000),
        flowAccount('6200', 'EXPENSE', 'not-deductible', 50_000),
        balance('1000', 'ASSET', 'L1', 0, 6_850_000),
        balance('3000', 'EQUITY', 'L25', 0, 6_850_000),
      ]),
      rules,
    );
    expect(f.lines['3'].cents).toBe(8_000_000);
    expect(f.lines['26'].cents).toBe(1_050_000);
    expect(f.lines['28'].cents).toBe(6_950_000);
    expect(f.lines['31'].cents).toBe(1_459_500);
    expect(f.lines['35'].cents).toBe(1_459_500);
    expect(f.reconciliation['1'].cents).toBe(6_850_000);
    expect(f.reconciliation['10'].cents).toBe(6_950_000);
    expect(f.balanceSheet['L15'].closing.cents).toBe(f.balanceSheet['L28'].closing.cents);
    expect(f.balanceSheetRequired).toBe(false);
    expect(f.lines['1a'].sources[0].id).toBe('j4000');
    expect(f.problems.filter((p) => !p.startsWith('Tax of $500'))).toEqual([]);
  });

  it('gives no taxable income while an account has no return line', () => {
    const f = buildForm1120(input([flowAccount('4000', 'REVENUE', '1a', 10_000_000), flowAccount('6999', 'EXPENSE', null, 1)]), rules);
    expect(f.lines['28'].cents).toBeNull();
    expect(f.unmapped).toEqual([{ accountId: '6999', number: '6999', name: 'Account 6999', cents: 1 }]);
  });

  it('asks for tax depreciation instead of using the books', () => {
    const accounts = [flowAccount('4000', 'REVENUE', '1a', 10_000_000), flowAccount('6500', 'EXPENSE', '20', 500_000)];
    expect(buildForm1120(input(accounts), rules).lines['20'].cents).toBeNull();
    const f = buildForm1120(input(accounts, { taxDepreciation: known(2_000_000) }), rules);
    expect(f.lines['28'].cents).toBe(8_000_000);
    expect(f.reconciliation['8a'].cents).toBe(1_500_000);
    expect(f.reconciliation['10'].cents).toBe(8_000_000);
  });

  it('limits an earlier loss to 80% of taxable income', () => {
    const f = buildForm1120(input([flowAccount('4000', 'REVENUE', '1a', 10_000_000)], { lossCarryforward: known(50_000_000) }), rules);
    expect(f.lines['29a'].cents).toBe(8_000_000);
    expect(f.lines['30'].cents).toBe(2_000_000);
    expect(f.lines['31'].cents).toBe(420_000);
  });

  it('limits gifts to 10% less the 1% floor', () => {
    const f = buildForm1120(input([flowAccount('4000', 'REVENUE', '1a', 10_000_000), flowAccount('6700', 'EXPENSE', '19', 2_000_000)]), rules);
    expect(f.lines['19'].cents).toBe(900_000);
    expect(f.reconciliation['5b'].cents).toBe(1_100_000);
    expect(f.reconciliation['10'].cents).toBe(f.lines['28'].cents);
  });

  it('owes nothing in a loss year', () => {
    const f = buildForm1120(input([flowAccount('6000', 'EXPENSE', '26', 1_000_000)]), rules);
    expect(f.lines['28'].cents).toBe(-1_000_000);
    expect(f.lines['31'].cents).toBe(0);
  });

  it('matches the IRS test return, scenario 1 for 2026', () => {
    const f = buildForm1120(
      input([flowAccount('4000', 'REVENUE', '10', 39_557_000_000), flowAccount('6000', 'EXPENSE', '26', 25_663_114_100)], {
        creditsAndOtherTaxes: known(-1_635_600),
        payments: [{ kind: 'deposit', id: 'est', cents: 3_000_000_000 }],
      }),
      rules,
    );
    expect(f.lines['11'].cents).toBe(39_557_000_000);
    expect(f.lines['28'].cents).toBe(13_893_885_900);
    expect(f.lines['30'].cents).toBe(13_893_885_900);
    expect(f.lines['31'].cents).toBe(2_916_080_400);
    expect(f.lines['36'].cents).toBe(83_919_600);
    expect(f.balanceSheetRequired).toBe(true);
  });

  it('says when the balance sheet does not balance', () => {
    const f = buildForm1120(input([balance('1000', 'ASSET', 'L1', 0, 1_000_000)]), rules);
    expect(f.problems.some((p) => p.includes('does not balance'))).toBe(true);
  });
});

describe('North Carolina', () => {
  it('uses 2% and the franchise tax minimum and cap', () => {
    const at = (netWorth: number): number | null =>
      estimateNorthCarolina({ federalLine28: known(5_000_000), adjustments: known(0), shareInState: 1, netWorth: known(netWorth) }, rules).franchiseTax.cents;
    expect(at(0)).toBe(20_000);
    expect(at(30_000_000)).toBe(45_000);
    expect(at(100_000_000)).toBe(50_000);
    expect(at(200_000_000)).toBe(200_000);
    expect(estimateNorthCarolina({ federalLine28: known(5_000_000), adjustments: known(0), shareInState: 1, netWorth: known(0) }, rules).incomeTax.cents).toBe(100_000);
  });
  it('waits for the share of sales in the state', () => {
    expect(estimateNorthCarolina({ federalLine28: known(5_000_000), adjustments: known(0), shareInState: null, netWorth: known(0) }, rules).total.cents).toBeNull();
  });
});

describe('money', () => {
  it('reads and multiplies without floating point drift', () => {
    expect(toCents('1234.565')).toBe(123_457);
    expect(toCents('-0.10')).toBe(-10);
    expect(mulRate(1_005, 0.5)).toBe(503);
    expect(mulRate(-1_005, 0.5)).toBe(-503);
    expect(() => toCents('abc')).toThrow();
  });
  it('refuses a year it has no rules for', () => {
    expect(() => rulesFor(2027)).toThrow('2027');
  });
});
