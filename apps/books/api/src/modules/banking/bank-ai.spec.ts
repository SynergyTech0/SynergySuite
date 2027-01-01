import { aiCompany, aiKeyConfig, aiPrompt, aiSource, questionFor, readAnswers } from './bank-ai';
import { cleanText, holdReason, isPayout, vendorKey } from './bank-text';
import { suggestCategory } from './bank-categories';
import { pairPayouts, payoutSplits, payoutsAreIncome, splitOf } from './stripe-payouts';

const accounts = [
  { number: '6410', name: 'Software & Subscriptions', type: 'EXPENSE' },
  { number: '4020', name: 'Service Revenue', type: 'REVENUE' },
];

describe('what leaves Books for the AI', () => {
  it('drops card digits, references, dates and addresses', () => {
    const text = cleanText('PURCHASE 1105 EXAMPLE SOFTWARE XXXX1234 billing@example.com CKCD 5734 XXXXXXXXXXXX9876');
    expect(text).toContain('EXAMPLE SOFTWARE');
    expect(text).not.toMatch(/\d{3}|@|XXXX/);
  });

  it('sends direction and cleaned text, never the amount', () => {
    const q = questionFor('EXAMPLE SOFTWARE 88123456', 'DEBIT')!;
    expect(q).toEqual({ ref: expect.stringMatching(/^[0-9a-f]{12}$/), text: 'EXAMPLE SOFTWARE', money: 'out' });
    expect(aiPrompt(accounts, [q])).not.toContain('88123456');
  });

  it('holds back people, health, transfers and returned items', () => {
    expect(holdReason('Zelle payment to PAT EXAMPLE', 'DEBIT')).toBe('person');
    expect(holdReason('Wire to PAT EXAMPLE', 'DEBIT')).toBe('person');
    expect(holdReason('Contractor direct deposit to PAT EXAMPLE', 'DEBIT')).toBe('person');
    expect(holdReason('Wire to NORTHGATE SYSTEMS LLC', 'DEBIT')).toBeNull();
    expect(suggestCategory('International wire fee', 'DEBIT')).toBe('bank-fees');
    expect(holdReason('EXAMPLE FAMILY DENTAL', 'DEBIT')).toBe('health');
    expect(holdReason('ONLINE TRANSFER TO SAV', 'DEBIT')).toBe('transfer');
    expect(holdReason('RETURN OF POSTED CHECK / ITEM', 'CREDIT')).toBe('returned');
    expect(holdReason('WAL-MART #123', 'DEBIT')).toBe('personal');
  });
});

describe('vendor memory', () => {
  it('gives one vendor one key across references and resellers', () => {
    expect(vendorKey('GITHUB, INC. 415-448-6673')).toBe(vendorKey('GITHUB INC 8812'));
    expect(vendorKey('PAYPAL *IONOS INC 402935')).toBe(vendorKey('IONOS INC'));
    expect(vendorKey('CHECK 1042')).toBeNull();
  });

  it('keeps different people apart', () => {
    expect(vendorKey('Zelle payment to PAT EXAMPLE')).not.toBe(vendorKey('Zelle payment to SAM EXAMPLE'));
    expect(vendorKey('Wire to PAT EXAMPLE')).toBe('PAT EXAMPLE');
    expect(vendorKey('Wire to SAM EXAMPLE')).toBe('SAM EXAMPLE');
    expect(vendorKey('WIRE IN ORG=NORTHGATE SYSTEMS LTD OBI=INV 1042')).toBe('NORTHGATE SYSTEMS');
    for (const unnamed of ['WIRE TRANSFER', 'WIRE IN REF 261130XXXX0085', 'Incoming wire']) expect(vendorKey(unnamed)).toBeNull();
    expect(vendorKey('Payroll direct deposit to PAT EXAMPLE')).toBe('PAT EXAMPLE');
    expect(vendorKey('CONTRACTOR SUPPLY HOUSE')).toBe('CONTRACTOR SUPPLY');
    expect(vendorKey('BARBED WIRE BBQ')).toBe('BARBED WIRE');
  });
});

describe('answers from the AI', () => {
  const q = questionFor('EXAMPLE SOFTWARE', 'DEBIT')!;
  const answer = (over: object) => ({ answers: [{ ref: q.ref, kind: 'business', account: '6410', sure: 'high', ...over }] });

  it('accepts an account that exists', () => {
    expect(readAnswers(answer({}), accounts, [q])).toEqual([{ ref: q.ref, kind: 'business', account: '6410', sure: 'high' }]);
  });

  it('turns unknown accounts and income for money out into review', () => {
    for (const account of ['9999', '4020', 'none']) {
      expect(readAnswers(answer({ account }), accounts, [q])[0]).toMatchObject({ kind: 'unclear', account: 'none' });
    }
  });

  it('ignores lines it did not ask about, repeats and broken replies', () => {
    expect(readAnswers(answer({ ref: 'other' }), accounts, [q])).toEqual([]);
    expect(readAnswers({ answers: [...answer({}).answers, ...answer({ kind: 'personal' }).answers] }, accounts, [q])).toHaveLength(1);
    for (const broken of [null, 'text', { answers: 'x' }, { answers: [null] }]) expect(readAnswers(broken, accounts, [q])).toEqual([]);
  });
});

describe('the connection setting', () => {
  it('is off unless set, for one company, and never borrows the shared key', () => {
    expect(aiSource({})).toBe('off');
    expect(aiSource({ BOOKS_BANK_AI: 'worker' })).toBe('worker');
    expect(aiCompany('org1', {})).toBe(false);
    expect(aiCompany('org2', { BOOKS_BANK_AI_COMPANY: 'org1' })).toBe(false);
    expect(aiKeyConfig({ AI_API_KEY: 'shared', AI_PROVIDER: 'openai' })).toBeNull();
  });
});

describe('card payouts', () => {
  const date = new Date('2026-12-10T00:00:00Z');
  const payout = (id: string, amount: number, day: string) => ({ id, amount, arrival_date: Date.parse(day) / 1000, status: 'paid', automatic: true });

  it('leaves payouts without an account until the company says they are its income', () => {
    expect(payoutsAreIncome({})).toBe(false);
    expect(payoutsAreIncome({ BOOKS_PAYOUTS_ARE_INCOME: 'yes' })).toBe(true);
  });

  it('knows a payout from a fee and a returned item', () => {
    expect(isPayout('STRIPE DES:TRANSFER', 'CREDIT')).toBe(true);
    expect(isPayout('STRIPE DES:TRANSFER', 'DEBIT')).toBe(false);
  });

  it('pairs each payout with one line, nearest date first', () => {
    const lines = [{ id: 'a', date, cents: 9680 }, { id: 'b', date: new Date('2026-12-12T00:00:00Z'), cents: 9680 }];
    const pairs = pairPayouts(lines, [payout('p1', 9680, '2026-12-10'), payout('p2', 9680, '2026-12-12'), payout('p3', 9680, '2026-11-01')]);
    expect([pairs.get('a')?.id, pairs.get('b')?.id]).toEqual(['p1', 'p2']);
    expect(pairPayouts([lines[0]], [payout('p3', 9680, '2026-11-01')]).size).toBe(0);
  });

  it('splits only when sales less fees equal the deposit', () => {
    const entries = [{ amount: 10000, fee: 320, type: 'charge' }, { amount: -9680, fee: 0, type: 'payout' }];
    expect(splitOf(9680, entries)).toEqual({ gross: 10000, fees: 320 });
    expect(splitOf(9000, entries)).toBeNull();
    expect(splitOf(9680, [])).toBeNull();
  });

  it('asks Stripe nothing without a key', async () => {
    expect((await payoutSplits([{ id: 'a', date, cents: 1 }], '')).size).toBe(0);
  });
});
