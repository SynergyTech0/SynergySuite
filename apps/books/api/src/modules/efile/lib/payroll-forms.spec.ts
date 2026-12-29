import { checkEfw2, writeEfw2, type Efw2Employee, type Efw2Employer } from './efw2';
import { buildForm940 } from './form-940';
import { buildForm941 } from './form-941';
import { buildForm944 } from './form-944';
import { buildNc3, nc3Record } from './nc3';
import { readPayFile } from './pay-import';
import { rulesFor } from './rules';
import { buildW2s, type PayStatement } from './w2';

const rules = rulesFor(2026);
const stub = (id: string, payDate: string, gross: number, over: Partial<PayStatement> = {}): PayStatement => ({
  id,
  imported: false,
  employeeId: 'e1',
  payDate,
  gross,
  federalWages: gross,
  socialSecurityWages: gross,
  medicareWages: gross,
  federalTax: Math.round(gross * 0.1),
  socialSecurityTax: Math.round(gross * 0.062),
  medicareTax: Math.round(gross * 0.0145),
  additionalMedicareTax: 0,
  state: 'NC',
  stateWages: gross,
  stateTax: Math.round(gross * 0.04),
  retirement401k: 0,
  healthCoverageCost: null,
  ...over,
});

const employer: Efw2Employer = {
  ein: '12-3456789',
  name: 'Sample Co',
  address: { line1: '1 Main St', city: 'Raleigh', state: 'NC', zip: '27601' },
  contact: { name: 'Pat Doe', phone: '919-555-0100', email: 'pat@example.com' },
  closedThisYear: false,
  bsoUserId: 'ABCD1234',
  ncWithholdingAccount: '600000000',
};
const person = (statements: PayStatement[], over: Partial<Efw2Employee> = {}): Efw2Employee => ({
  ssn: '123-45-6789',
  firstName: 'Ana',
  lastName: 'Lee',
  address: { line1: '2 Elm St', city: 'Durham', state: 'NC', zip: '27701-1234' },
  retirementPlan: false,
  w2: buildW2s(statements, rules)[0],
  ...over,
});

describe('W-2 and the Social Security file', () => {
  it('stops Social Security wages at $184,500', () => {
    const [w2] = buildW2s([stub('a', '2026-03-01', 15_000_000), stub('b', '2026-06-01', 5_000_000, { socialSecurityTax: 213_900 })], rules);
    expect(w2.boxes.socialSecurityWages.cents).toBe(18_450_000);
    expect(w2.boxes.socialSecurityTax.cents).toBe(1_143_900);
    expect(w2.boxes.medicareWages.cents).toBe(20_000_000);
    expect(w2.problems).toEqual([]);
  });

  it('flags withholding that does not match the wages', () => {
    const [w2] = buildW2s([stub('a', '2026-03-01', 100_000, { socialSecurityTax: 1 })], rules);
    expect(w2.problems[0]).toContain('6.2%');
  });

  it('leaves a box empty when a paycheck lacks the figure', () => {
    const [w2] = buildW2s([stub('a', '2026-03-01', 100_000, { federalWages: null })], rules);
    expect(w2.boxes.wages.cents).toBeNull();
    expect(checkEfw2(employer, [person([stub('a', '2026-03-01', 100_000, { federalWages: null })])])[0]).toContain('Federal wages is missing');
  });

  it('writes 512-character records at the published positions', () => {
    const file = writeEfw2(employer, [person([stub('a', '2026-03-27', 400_000), stub('b', '2026-04-10', 400_000)])], { withStates: true });
    const lines = file.split('\r\n');
    expect(lines.pop()).toBe('');
    expect(lines.map((l) => l.slice(0, 2))).toEqual(['RA', 'RE', 'RW', 'RS', 'RT', 'RF']);
    expect(lines.every((l) => l.length === 512)).toBe(true);
    const at = (line: number, from: number, to: number): string => lines[line].slice(from - 1, to);
    expect(at(0, 3, 11)).toBe('123456789');
    expect(at(0, 12, 19)).toBe('ABCD1234');
    expect(at(0, 36, 37)).toBe('98');
    expect(at(0, 446, 485).trim()).toBe('pat@example.com');
    expect(at(0, 500, 500)).toBe('L');
    expect(at(1, 3, 6)).toBe('2026');
    expect(at(1, 219, 219)).toBe('R');
    expect(at(2, 3, 11)).toBe('123456789');
    expect(at(2, 188, 198)).toBe('00000800000');
    expect(at(2, 199, 209)).toBe('00000080000');
    expect(at(2, 221, 231)).toBe('00000049600');
    expect(at(2, 243, 253)).toBe('00000011600');
    expect(at(2, 265, 275)).toBe(' '.repeat(11));
    expect(at(3, 3, 4)).toBe('37');
    expect(at(3, 248, 267)).toBe('600000000           ');
    expect(at(3, 276, 286)).toBe('00000800000');
    expect(at(3, 287, 297)).toBe('00000032000');
    expect(at(4, 3, 9)).toBe('0000001');
    expect(at(4, 10, 24)).toBe('000000000800000');
    expect(at(4, 85, 99)).toBe('000000000011600');
    expect(at(5, 8, 16)).toBe('000000001');
  });

  it('lists both states when one paycheck has tax for two', () => {
    const two = { otherStates: [{ state: 'NJ', wages: 90_000, tax: 1_500 }] };
    const [w2] = buildW2s([stub('a', '2026-03-27', 100_000, two), stub('b', '2026-04-10', 100_000, two), stub('c', '2026-04-24', 100_000)], rules);
    expect(w2.states.map((s) => [s.state, s.wages.cents, s.tax.cents])).toEqual([
      ['NC', 300_000, 12_000],
      ['NJ', 180_000, 3_000],
    ]);
    expect(w2.problems).toEqual([]);
  });

  it('asks for the wages of a second state instead of assuming them', () => {
    const [w2] = buildW2s([stub('a', '2026-03-27', 100_000, { otherStates: [{ state: 'NJ', wages: null, tax: 1_500 }] })], rules);
    expect(w2.states[1].wages).toMatchObject({ cents: null, missing: ['NJ wages is missing on the paycheck dated 2026-03-27.'] });
  });

  it('leaves out a state with no income tax, and flags tax withheld for one', () => {
    const at = (tax: number) => buildW2s([stub('a', '2026-03-27', 100_000, { state: 'SD', stateWages: null, stateTax: tax })], rules)[0];
    expect(at(0)).toMatchObject({ states: [], problems: [] });
    expect(at(500).problems).toEqual(['SD has no income tax on wages, but tax was withheld for it.']);
  });

  it('writes only North Carolina state records', () => {
    const file = writeEfw2(employer, [person([stub('a', '2026-03-27', 100_000, { otherStates: [{ state: 'NJ', wages: 100_000, tax: 1_500 }] })])], { withStates: true });
    expect(file.split('\r\n').map((l) => l.slice(0, 2))).toEqual(['RA', 'RE', 'RW', 'RS', 'RT', 'RF', '']);
    expect(file.split('\r\n')[3].slice(286, 297)).toBe('00000004000');
  });

  it('will not write the file with a bad or repeated Social Security number', () => {
    const p = person([stub('a', '2026-03-27', 400_000)]);
    expect(() => writeEfw2(employer, [{ ...p, ssn: '900-12-3456' }], { withStates: false })).toThrow('starts with those digits');
    expect(() => writeEfw2(employer, [p, p], { withStates: false })).toThrow('same Social Security number');
  });
});

describe('Form 944', () => {
  const statements = [stub('a', '2026-03-27', 1_000_000), stub('b', '2026-04-10', 1_000_000), stub('c', '2026-04-24', 500_000), stub('d', '2025-12-31', 900_000)];
  const base = { statements, deposits: [], lookbackTax: 0, toldToFile: true };

  it('adds up the whole year and matches the quarters', () => {
    const f = buildForm944(base, rules);
    const quarters = ([1, 2] as const).map((q) => buildForm941({ statements, deposits: [], lookbackTax: 0, priorQuarterTax: 0, activeOnThe12th: 1 }, q, rules));
    expect(f.lines['1'].cents).toBe(2_500_000);
    expect(f.lines['2'].cents).toBe(quarters.reduce((t, q) => t + (q.lines['3'].cents as number), 0));
    expect(Math.abs((f.lines['9'].cents as number) - quarters.reduce((t, q) => t + (q.lines['12'].cents as number), 0))).toBeLessThanOrEqual(2);
    expect(f.months.reduce((t, m) => t + m, 0)).toBe(f.lines['9'].cents);
    expect(f.months.map((m) => m > 0)).toEqual([false, false, true, true, false, false, false, false, false, false, false, false]);
    expect(f.lines['11'].cents).toBe(f.lines['9'].cents);
    expect(f.schedule).toBe('monthly');
    expect(f.dueDate).toBe('2027-02-01');
    expect(f.problems).toEqual([]);
  });
  it('asks for what it cannot know', () => {
    const f = buildForm944({ ...base, deposits: null, lookbackTax: null, toldToFile: false }, rules);
    expect(f.lines['11'].cents).toBeNull();
    expect(f.problems.join(' ')).toMatch(/told in writing.*lookback/);
  });
});

describe('Pay with no tax taken out', () => {
  const csv = [
    'Employee,Pay date,Gross,Federal wages,Social Security wages,Medicare wages,Federal income tax,Social Security,Medicare,State,Federal income tax not withheld,Social Security not withheld,Medicare not withheld',
    'Ana Lee,05/15/2026,5000.00,5000.00,5000.00,5000.00,0,0,0,NC,800.00,310.00,72.50',
  ].join('\n');
  const read = readPayFile(csv);
  const run = (over: Partial<PayStatement> = {}): PayStatement[] => read.statements.map((p) => ({ ...p, stateWages: p.gross, ...over }));

  it('reads what was due but not withheld', () => {
    expect(read.problems).toEqual([]);
    expect(read.unusedColumns).toEqual([]);
    expect(read.statements[0].notWithheld).toEqual({ federalTax: 80000, socialSecurityTax: 31000, medicareTax: 7250 });
  });

  it('owes both halves and the income tax on the 941 and 944', () => {
    const f941 = buildForm941({ statements: run(), deposits: [], lookbackTax: 0, priorQuarterTax: 0, activeOnThe12th: 1 }, 2, rules);
    expect(f941.lines['3'].cents).toBe(80000);
    expect(Math.abs(f941.lines['7'].cents as number)).toBeLessThan(3);
    expect(f941.lines['12'].cents).toBe(80000 + 2 * (31000 + 7250));
    expect(f941.months).toEqual([0, 156500, 0]);
    expect(f941.problems).toEqual([]);
    const f944 = buildForm944({ statements: run(), deposits: [], lookbackTax: 0, toldToFile: true }, rules);
    expect(f944.lines['9'].cents).toBe(156500);
    expect(f944.problems).toEqual([]);
  });

  it('shows only tax really withheld on the W-2', () => {
    const [w2] = buildW2s(run(), rules);
    expect(w2.boxes.wages.cents).toBe(500000);
    expect([w2.boxes.federalTax.cents, w2.boxes.socialSecurityTax.cents, w2.boxes.medicareTax.cents]).toEqual([0, 0, 0]);
    expect(w2.problems).toEqual([]);
  });

  it('still flags a paycheck that says nothing about the missing tax', () => {
    const plain = run({ notWithheld: undefined });
    expect(buildW2s(plain, rules)[0].problems).toHaveLength(2);
    expect(buildForm944({ statements: plain, deposits: [], lookbackTax: 0, toldToFile: true }, rules).problems).toHaveLength(1);
  });
});

describe('Form 941', () => {
  const statements = [stub('a', '2026-04-10', 1_000_033), stub('b', '2026-04-24', 1_000_033), stub('c', '2026-05-08', 1_000_033), stub('q1', '2026-03-27', 9_999)];
  const base = { statements, deposits: [], lookbackTax: 0, priorQuarterTax: 500_000, activeOnThe12th: 1 };

  it('works the lines and ties the payday liabilities to line 12', () => {
    const f = buildForm941(base, 2, rules);
    expect(f.lines['2'].cents).toBe(3_000_099);
    expect(f.lines['5a-tax'].cents).toBe(372_012);
    expect(f.lines['5c-tax'].cents).toBe(87_003);
    expect(f.lines['5e'].cents).toBe(459_015);
    expect(f.lines['3'].cents).toBe(300_009);
    expect(f.lines['7'].cents).toBe(3 * (62_002 + 14_500) - (186_006 + 43_502));
    expect(f.lines['12'].cents).toBe(759_024 + (f.lines['7'].cents as number));
    expect(f.liabilities.reduce((t, l) => t + l.cents, 0)).toBe(f.lines['12'].cents);
    expect(f.months.reduce((a, b) => a + b, 0)).toBe(f.lines['12'].cents);
    expect(f.months[2]).toBe(0);
    expect(f.schedule).toBe('monthly');
    expect(f.lines['14'].cents).toBe(f.lines['12'].cents);
    expect(f.dueDate).toBe('2026-07-31');
  });

  it('does not say what is owed when the deposits are unknown', () => {
    const f = buildForm941({ ...base, deposits: null }, 2, rules);
    expect(f.lines['12'].cents).not.toBeNull();
    expect(f.lines['14'].cents).toBeNull();
    expect(f.lines['14'].missing[0]).toContain('deposits');
  });

  it('adds the extra Medicare tax above $200,000 only', () => {
    const f = buildForm941({ ...base, statements: [stub('x', '2026-04-10', 19_000_000), stub('y', '2026-05-10', 2_000_000)] }, 2, rules);
    expect(f.lines['5d'].cents).toBe(1_000_000);
    expect(f.lines['5d-tax'].cents).toBe(9_000);
  });
});

describe('Form 940', () => {
  const statements = [stub('a', '2026-03-27', 500_000), stub('b', '2026-04-10', 500_000), stub('c', '2026-04-10', 300_000, { employeeId: 'e2' })];

  it('taxes the first $7,000 per person at 0.6%', () => {
    const f = buildForm940({ statements, exempt: [], deposits: [], stateUnemployment: 'paid-in-full-on-time' }, rules);
    expect(f.lines['3'].cents).toBe(1_300_000);
    expect(f.lines['5'].cents).toBe(300_000);
    expect(f.lines['7'].cents).toBe(1_000_000);
    expect(f.lines['12'].cents).toBe(6_000);
    expect(f.quarters).toBeNull();
  });

  it('stays open until the state unemployment question is answered', () => {
    const f = buildForm940({ statements, exempt: [], deposits: [], stateUnemployment: 'unknown' }, rules);
    expect(f.lines['8'].cents).toBe(6_000);
    expect(f.lines['12'].cents).toBeNull();
  });

  it('splits by quarter when the tax is over $500', () => {
    const many = Array.from({ length: 13 }, (_, i) => stub(`m${i}`, i < 6 ? '2026-02-01' : '2026-08-01', 700_000, { employeeId: `m${i}` }));
    const f = buildForm940({ statements: many, exempt: [], deposits: [], stateUnemployment: 'paid-in-full-on-time' }, rules);
    expect(f.lines['12'].cents).toBe(54_600);
    expect(f.quarters).toEqual([25_200, 0, 29_400, 0]);
  });

  it('leaves California credit reduction open', () => {
    const f = buildForm940({ statements: [stub('a', '2026-03-27', 500_000, { state: 'CA' })], exempt: [], deposits: [], stateUnemployment: 'paid-in-full-on-time' }, rules);
    expect(f.lines['11'].cents).toBeNull();
  });
});

describe('NC-3', () => {
  const base = {
    year: 2026,
    account: '600000000',
    ein: '12-3456789',
    name: 'Sample Co',
    address: { line1: '1 Main St', city: 'Raleigh', state: 'NC', zip: '27601' },
    months: [0, 0, 16_000, 16_000, 0, 0, 0, 0, 0, 0, 0, 0],
    reportedPayments: 32_000,
    withheldOnW2s: 32_000,
    withheldOn1099s: 0,
  };
  it('fits the state layout', () => {
    const r = nc3Record(base);
    expect(r).toHaveLength(512);
    expect(r.slice(0, 26)).toBe('NC32026600000000123456789F');
    expect(r.slice(221, 243)).toBe('0000001600000000016000');
    expect(r.slice(342, 353)).toBe('00000032000');
    expect(r.slice(502)).toBe(' '.repeat(10));
  });
  it('adds up North Carolina tax by month, from either state on a paycheck', () => {
    const statements = [
      stub('a', '2026-03-27', 100_000),
      stub('b', '2026-04-10', 100_000, { state: 'NJ', stateTax: 900, otherStates: [{ state: 'NC', wages: 100_000, tax: 2_500 }] }),
      stub('c', '2026-04-24', 100_000, { state: 'SD', stateTax: 0 }),
      stub('d', '2025-12-31', 100_000),
    ];
    const f = buildNc3({ statements, reported: 6_500, on1099s: 0 }, rules);
    expect(f.months.map((m) => m.cents)).toEqual([0, 0, 4_000, 2_500, 0, 0, 0, 0, 0, 0, 0, 0]);
    expect(f.lines.onW2s.cents).toBe(6_500);
    expect(f.lines.difference.cents).toBe(0);
    expect(f.problems).toEqual([]);
    expect(buildNc3({ statements, reported: 6_000, on1099s: 0 }, rules).problems[0]).toContain('do not agree');
    expect(buildNc3({ statements, reported: null, on1099s: 0 }, rules).lines.difference.cents).toBeNull();
  });
  it('stops when the months and W-2s disagree', () => {
    expect(() => nc3Record({ ...base, withheldOnW2s: 31_999 })).toThrow('do not add up');
  });
});
