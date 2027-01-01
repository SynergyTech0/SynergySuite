import { boughtOn, matchReceipts, sameCard, sameNumber, sameVendor, type MatchLine, type MatchReceipt } from './receipt-match';

const day = (d: string) => new Date(`${d}T00:00:00Z`);
const receipt = (over: Partial<MatchReceipt>): MatchReceipt => ({
  id: 'r1',
  kind: 'RECEIPT',
  vendor: 'Acme Hosting',
  docNumber: null,
  paidWith: null,
  cents: 1999,
  date: day('2026-10-15'),
  ...over,
});
const line = (over: Partial<MatchLine>): MatchLine => ({
  id: 'l1',
  description: 'PURCHASE 1015 ACME HOSTING NY CKCD 4816 XXXXXXXXXX861234',
  direction: 'DEBIT',
  cents: 1999,
  date: day('2026-10-16'),
  ...over,
});

describe('reading a bank line', () => {
  it('takes the day of the purchase from the text, across a year end too', () => {
    expect(boughtOn('CHECKCARD 1015 ACME', day('2026-10-19'))).toEqual(day('2026-10-15'));
    expect(boughtOn('CHECKCARD 1231 ACME', day('2027-01-04'))).toEqual(day('2026-12-31'));
    expect(boughtOn('PURCHASE 9941 ACME', day('2026-10-19'))).toEqual(day('2026-10-19'));
    expect(boughtOn('Transfer 1015', day('2026-10-19'))).toEqual(day('2026-10-19'));
  });

  it('knows a vendor the bank cut short, but not from a general word', () => {
    expect(sameVendor('National Paper Market', 'CHECKCARD 1002 NATIONAL PAPER MAR')).toBe(true);
    expect(sameVendor('Google Play (Paperleaf Corporation)', 'GOOGLE *Paperl Mountain View')).toBe(true);
    expect(sameVendor('Google Play (Other Games)', 'GOOGLE *Paperl Mountain View')).toBe(false);
    expect(sameVendor('Payment Services Inc', 'PAYMENT SERVICES')).toBe(false);
    expect(sameVendor('NC DMV', 'GOV*NC DMV RALEIGH')).toBe(true);
  });

  it('finds the part of an order number the bank shows', () => {
    expect(sameNumber('5550123456', 'ACME#XXXXX2345 TX')).toBe(true);
    expect(sameNumber('5550123456', 'ACME#XXXXX9870 TX')).toBe(false);
    expect(sameNumber('123', 'ACME#1234')).toBe(false);
  });

  it('tells a different card apart', () => {
    const text = 'PURCHASE 1015 ACME CKCD 4816 XXXXXXXXXX861234';
    expect(sameCard('Visa ending 1234', text)).toBe(true);
    expect(sameCard('Visa ending 34', text)).toBe(true);
    expect(sameCard('Visa ending 9999', text)).toBe(false);
    expect(sameCard('Cash App Card', text)).toBe(false);
    expect(sameCard('Cash App: debit card', 'PMNT SENT 0604 CASH APP*ANA')).toBe(null);
    expect(sameCard(null, text)).toBe(null);
  });
});

describe('matching', () => {
  it('needs the exact amount and the right direction', () => {
    expect(matchReceipts([receipt({})], [line({})])).toEqual([{ receiptId: 'r1', lineId: 'l1', sure: 'high', days: 0, why: 'vendor' }]);
    expect(matchReceipts([receipt({ cents: 2000 })], [line({})])).toEqual([]);
    expect(matchReceipts([receipt({ kind: 'REFUND' })], [line({})])).toEqual([]);
    expect(matchReceipts([receipt({ kind: 'REFUND' })], [line({ direction: 'CREDIT' })])).toHaveLength(1);
    expect(matchReceipts([receipt({ cents: null })], [line({})])).toEqual([]);
  });

  it('never uses a receipt paid with another card', () => {
    expect(matchReceipts([receipt({ paidWith: 'Visa ending 9999' })], [line({})])).toEqual([]);
  });

  it('gives two equal charges on one day their own receipts by order number', () => {
    const matches = matchReceipts(
      [receipt({ id: 'a', docNumber: '5550061181' }), receipt({ id: 'b', docNumber: '5550091182' })],
      [
        line({ id: 'x', description: 'PURCHASE 1015 ACME#XXXXX9118 CKCD XXXXXXXXXX861234' }),
        line({ id: 'y', description: 'PURCHASE 1015 ACME#XXXXX6118 CKCD XXXXXXXXXX861234' }),
      ],
    );
    expect(Object.fromEntries(matches.map((m) => [m.receiptId, m.lineId]))).toEqual({ a: 'y', b: 'x' });
  });

  it('does not guess when only the amount fits and two payments could be it', () => {
    const other = { description: 'CHECKCARD 1015 SOMETHING ELSE' };
    expect(matchReceipts([receipt({})], [line(other)])).toEqual([
      { receiptId: 'r1', lineId: 'l1', sure: 'medium', days: 0, why: 'amount' },
    ]);
    expect(matchReceipts([receipt({})], [line(other), line({ ...other, id: 'l2' })])).toEqual([]);
  });

  it('lets a bill be paid weeks later, but only by the same vendor', () => {
    const bill = receipt({ kind: 'INVOICE', date: day('2026-09-20') });
    expect(matchReceipts([bill], [line({})])[0]).toMatchObject({ sure: 'medium', days: 25 });
    expect(matchReceipts([bill], [line({ description: 'CHECKCARD 1015 SOMEONE ELSE' })])).toEqual([]);
    expect(matchReceipts([receipt({ date: day('2026-09-20') })], [line({})])).toEqual([]);
  });

  it('uses each receipt and each line once', () => {
    expect(matchReceipts([receipt({}), receipt({ id: 'r2' })], [line({})])).toHaveLength(1);
    expect(matchReceipts([receipt({})], [line({}), line({ id: 'l2' })])).toHaveLength(1);
  });
});
