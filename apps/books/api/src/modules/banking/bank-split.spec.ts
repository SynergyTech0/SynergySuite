import { billName, companyCents, homeBillFor, homeParts, isHomeShare, partText, readHomeOffice, readSplit, sameSplit, totalCents, withSplit } from './bank-split';

const office = { officeSqFt: 350, homeSqFt: 1800, ownerAccountId: '3200', bills: [{ name: 'Lakeside Electric', accountId: '6300' }] };

describe('the home office share', () => {
  it('gives the company its part to the cent', () => {
    expect([21000, 33500, 9175].map((c) => homeParts(c, '6300', office).map((p) => p.cents))).toEqual([
      [4083, 16917],
      [6514, 26986],
      [1784, 7391],
    ]);
  });

  it('always adds up to the bank amount', () => {
    for (const [officeSqFt, homeSqFt] of [[350, 1800], [1, 3], [133.5, 2001], [999, 1000]]) {
      for (let cents = 1; cents < 3000; cents += 7) {
        const parts = homeParts(cents, '6300', { ...office, officeSqFt, homeSqFt });
        expect(totalCents(parts)).toBe(cents);
        expect(parts.every((p) => Number.isInteger(p.cents) && p.cents > 0)).toBe(true);
      }
    }
  });

  it('is recognized in parts typed by hand, and only when they match', () => {
    expect(isHomeShare(homeParts(21000, '6300', office), office)).toBe(true);
    expect(isHomeShare([{ accountId: '6300', cents: 10000 }, { accountId: '3200', cents: 11000 }], office)).toBe(false);
    expect(isHomeShare(homeParts(21000, '6300', office), null)).toBe(false);
    expect(companyCents(21000, office)).toBe(4083);
  });

  it('is off until the areas make sense', () => {
    expect(readHomeOffice({ homeOffice: office })).toEqual(office);
    for (const bad of [null, {}, { homeOffice: { ...office, homeSqFt: 350 } }, { homeOffice: { ...office, officeSqFt: 0 } }, { homeOffice: { ...office, ownerAccountId: undefined } }]) {
      expect(readHomeOffice(bad)).toBeNull();
    }
  });
});

describe('home bills', () => {
  const found = (description: string, bills = office.bills) => homeBillFor({ description, direction: 'DEBIT' }, bills)?.name;

  it('are known however the bank writes the company', () => {
    expect(found('CHECKCARD  0604 SPI*LAKESIDE-ELECTRIC                             XXXXX55501   NC XXXXX1234')).toBe('Lakeside Electric');
    expect(found('LAKESIDE ELECTRIC DES:BILL PAY ID:XXXXX INDN:EXAMPLE CO ID:XXXXX PPD')).toBe('Lakeside Electric');
  });

  it('do not take in other companies, people or card payouts', () => {
    for (const other of ['LAKESIDE UNIVERSITY HOSPITAL DURHAM NC', 'LAKESIDES GRILL LELAND NC', 'Zelle payment to LAKESIDE ELECTRIC SMITH', 'STRIPE DES:TRANSFER ID:X INDN:EXAMPLE', 'CHECK 1021', '']) {
      expect(found(other)).toBeUndefined();
    }
  });

  it('get a name from the line, when it has one', () => {
    expect(billName('CHECKCARD  0604 SPI*LAKESIDE-ELECTRIC   XXXXX55501   NC')).toBe('LAKESIDE ELECTRIC');
    expect(billName('CHECK 1021')).toBeNull();
    expect(billName('Zelle payment to JANE DOE')).toBeNull();
  });
});

describe('a stored split', () => {
  const split = { parts: homeParts(21000, '6300', office), homeOffice: { officeSqFt: 350, homeSqFt: 1800 } };

  it('is read back and taken off without touching the rest', () => {
    const metadata = withSplit({ vendor: 'Lakeside' }, split);
    expect(readSplit(metadata)).toEqual(split);
    expect(withSplit(metadata, null)).toEqual({ vendor: 'Lakeside' });
    expect(readSplit(null)).toBeNull();
    expect(readSplit({ split: { parts: [{ accountId: 'a', cents: 1.5 }, { accountId: 'b', cents: 1 }] } })).toBeNull();
  });

  it('counts as the same whatever order its fields come back in', () => {
    const stored = { homeOffice: { homeSqFt: 1800, officeSqFt: 350 }, parts: split.parts.map(({ accountId, cents }) => ({ cents, accountId })) };
    expect(sameSplit(split, stored)).toBe(true);
    expect(sameSplit(split, { parts: split.parts })).toBe(false);
    expect(sameSplit(split, null)).toBe(false);
  });

  it('says in the ledger how the share was worked out', () => {
    expect(partText('LAKESIDE', split, 0)).toBe('LAKESIDE (company share of a home bill, 350 of 1,800 sq ft, 19.44%)');
    expect(partText('LAKESIDE', split, 1)).toBe('LAKESIDE (owner share of a home bill, 350 of 1,800 sq ft, 19.44%)');
    expect(partText('LAKESIDE', { parts: [{ accountId: 'a', cents: 1, note: 'toner' }, { accountId: 'b', cents: 1 }] }, 0)).toBe('LAKESIDE (toner)');
  });
});
