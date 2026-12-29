import { decide1099, type Payee, type PayeePayment } from './form-1099';
import { rulesFor } from './rules';

const rules = rulesFor(2026);
let n = 0;
const paid = (cents: number, over: Partial<PayeePayment> = {}): PayeePayment => ({
  source: { kind: 'bill-payment', id: `p${++n}`, cents },
  date: '2026-05-01',
  paidBy: 'ach',
  paidFor: 'services',
  ...over,
});
const payee = (payments: PayeePayment[], over: Partial<Payee> = {}): Payee => ({
  vendorId: 'v',
  name: 'Sample Payee',
  kind: 'individual',
  foreign: false,
  workedInUs: null,
  w8OnFile: false,
  hasTin: true,
  hasAddress: true,
  payments,
  withheld: [],
  ...over,
});

describe('who gets a 1099 for 2026', () => {
  it('starts at exactly $2,000', () => {
    expect(decide1099(payee([paid(199_999)]), rules).result).toBe('no-form');
    const d = decide1099(payee([paid(150_000), paid(50_000)]), rules);
    expect(d.result).toBe('form-needed');
    expect(d.forms[0].form).toBe('1099-NEC');
    expect(d.forms[0].boxes['NEC-1a']?.cents).toBe(200_000);
    expect(d.forms[0].boxes['NEC-1a']?.sources).toHaveLength(2);
  });

  it('counts by the day money was paid, not the bill', () => {
    const d = decide1099(payee([paid(150_000, { date: '2025-12-31' }), paid(150_000, { date: '2026-01-01' })]), rules);
    expect(d.result).toBe('no-form');
  });

  it('needs no 1099 for work done outside the U.S. once a W-8BEN is on file', () => {
    const abroad = { ...payee([paid(900_000, { paidBy: 'payment-app' })]), foreign: true, hasTin: false, hasAddress: false };
    const first = decide1099(abroad, rules);
    expect(first.result).toBe('needs-answer');
    expect(first.questions.join(' ')).toMatch(/work in the U\.S\.\?.*W-8BEN/);
    const settled = decide1099({ ...abroad, workedInUs: false, w8OnFile: true }, rules);
    expect(settled).toMatchObject({ result: 'no-form', forms: [], questions: [], blockers: [] });
    expect(decide1099({ ...abroad, workedInUs: true, w8OnFile: true }, rules).questions[0]).toContain('1042-S');
    expect(decide1099({ ...abroad, payments: [paid(900_000, { paidFor: 'royalties' })], workedInUs: false, w8OnFile: true }, rules).questions[0]).toContain('1042-S');
  });
  it('counts app payments sent as friends and family', () => {
    const d = decide1099(payee([paid(900_000, { paidBy: 'payment-app-personal' })]), rules);
    expect(d.result).toBe('form-needed');
    expect(d.forms[0].boxes['NEC-1a']?.cents).toBe(900_000);
  });
  it('leaves out card and payment app payments', () => {
    const d = decide1099(payee([paid(900_000, { paidBy: 'card' }), paid(100_000)]), rules);
    expect(d.result).toBe('no-form');
    expect(d.leftOut).toHaveLength(1);
  });

  it('skips corporations except for legal and medical payments', () => {
    expect(decide1099(payee([paid(900_000)], { kind: 'corporation' }), rules).result).toBe('no-form');
    const law = decide1099(payee([paid(900_000, { paidFor: 'legal-fees' }), paid(100_000)], { kind: 'corporation' }), rules);
    expect(law.forms[0].boxes['NEC-1a']?.cents).toBe(900_000);
    expect(law.leftOut).toHaveLength(1);
  });

  it('puts settlements paid to a lawyer on 1099-MISC from $600', () => {
    const d = decide1099(payee([paid(60_000, { paidFor: 'legal-settlement' })]), rules);
    expect(d.forms).toEqual([{ form: '1099-MISC', boxes: { 'MISC-10': expect.objectContaining({ cents: 60_000 }) } }]);
  });

  it('asks instead of guessing', () => {
    const d = decide1099(payee([paid(300_000, { paidFor: 'unknown' })], { kind: 'unknown' }), rules);
    expect(d.result).toBe('needs-answer');
    expect(d.questions[0]).toContain('for?');
    const type = decide1099(payee([paid(300_000)], { kind: 'unknown' }), rules);
    expect(type.questions).toEqual(['Is Sample Payee a person, a partnership or a corporation? Their W-9 says.']);
  });

  it('files any amount when tax was withheld', () => {
    const d = decide1099(payee([paid(10_000)], { withheld: [{ kind: 'journal', id: 'w', cents: 2_400 }] }), rules);
    expect(d.forms[0].boxes['NEC-4']?.cents).toBe(2_400);
  });

  it('blocks a form with no tax number', () => {
    expect(decide1099(payee([paid(300_000)], { hasTin: false }), rules).blockers[0]).toContain('W-9');
  });
});
