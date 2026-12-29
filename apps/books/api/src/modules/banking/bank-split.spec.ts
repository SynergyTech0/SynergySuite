import { billName, companyCents, homeBillFor, homeParts, isHomeShare, partText, readHomeOffice, readSplit, sameSplit, totalCents, withSplit } from './bank-split';

const office = { officeSqFt: 400, homeSqFt: 1500, ownerAccountId: '3200', bills: [{ name: 'Duke Energy', accountId: '6300' }] };

describe('the home office share', () => {
  it('gives the company its part to the cent', () => {
    expect([25000, 40000, 13085].map((c) => homeParts(c, '6300', office).map((p) => p.cents))).toEqual([
      [6667, 18333],
      [10667, 29333],
      [3489, 9596],
    ]);
  });

  it('always adds up to the bank amount', () => {
    for (const [officeSqFt, homeSqFt] of [[400, 1500], [1, 3], [133.5, 2001], [999, 1000]]) {
      for (let cents = 1; cents < 3000; cents += 7) {
        const parts = homeParts(cents, '6300', { ...office, officeSqFt, homeSqFt });
        expect(totalCents(parts)).toBe(cents);
        expect(parts.every((p) => Number.isInteger(p.cents) && p.cents > 0)).toBe(true);
      }
    }
  });

  it('is recognized in parts typed by hand, and only when they match', () => {
    expect(isHomeShare(homeParts(25000, '6300', office), office)).toBe(true);
    expect(isHomeShare([{ accountId: '6300', cents: 10000 }, { accountId: '3200', cents: 15000 }], office)).toBe(false);
    expect(isHomeShare(homeParts(25000, '6300', office), null)).toBe(false);
    expect(companyCents(25000, office)).toBe(6667);
  });

  it('is off until the areas make sense', () => {
    expect(readHomeOffice({ homeOffice: office })).toEqual(office);
    for (const bad of [null, {}, { homeOffice: { ...office, homeSqFt: 400 } }, { homeOffice: { ...office, officeSqFt: 0 } }, { homeOffice: { ...office, ownerAccountId: undefined } }]) {
      expect(readHomeOffice(bad)).toBeNull();
    }
  });
});

describe('home bills', () => {
  const found = (description: string, bills = office.bills) => homeBillFor({ description, direction: 'DEBIT' }, bills)?.name;

  it('are known however the bank writes the company', () => {
    expect(found('CHECKCARD  1019 SPI*DUKE-ENERGY                             XXXXX79898   NC XXXXX8462')).toBe('Duke Energy');
    expect(found('DUKE ENERGY DES:BILL PAY ID:XXXXX INDN:SHANE CO ID:XXXXX PPD')).toBe('Duke Energy');
  });

  it('do not take in other companies, people or card payouts', () => {
    for (const other of ['DUKE UNIVERSITY HOSPITAL DURHAM NC', 'DUKES GRILL WILMINGTON NC', 'Zelle payment to DUKE ENERGY SMITH', 'STRIPE DES:TRANSFER ID:X INDN:SYNERGY', 'CHECK 1021', '']) {
      expect(found(other)).toBeUndefined();
    }
  });

  it('get a name from the line, when it has one', () => {
    expect(billName('CHECKCARD  1019 SPI*DUKE-ENERGY   XXXXX79898   NC')).toBe('DUKE ENERGY');
    expect(billName('CHECK 1021')).toBeNull();
    expect(billName('Zelle payment to JANE DOE')).toBeNull();
  });
});

describe('a stored split', () => {
  const split = { parts: homeParts(25000, '6300', office), homeOffice: { officeSqFt: 400, homeSqFt: 1500 } };

  it('is read back and taken off without touching the rest', () => {
    const metadata = withSplit({ vendor: 'Duke' }, split);
    expect(readSplit(metadata)).toEqual(split);
    expect(withSplit(metadata, null)).toEqual({ vendor: 'Duke' });
    expect(readSplit(null)).toBeNull();
    expect(readSplit({ split: { parts: [{ accountId: 'a', cents: 1.5 }, { accountId: 'b', cents: 1 }] } })).toBeNull();
  });

  it('counts as the same whatever order its fields come back in', () => {
    const stored = { homeOffice: { homeSqFt: 1500, officeSqFt: 400 }, parts: split.parts.map(({ accountId, cents }) => ({ cents, accountId })) };
    expect(sameSplit(split, stored)).toBe(true);
    expect(sameSplit(split, { parts: split.parts })).toBe(false);
    expect(sameSplit(split, null)).toBe(false);
  });

  it('says in the ledger how the share was worked out', () => {
    expect(partText('DUKE', split, 0)).toBe('DUKE (company share of a home bill, 400 of 1,500 sq ft, 26.67%)');
    expect(partText('DUKE', split, 1)).toBe('DUKE (owner share of a home bill, 400 of 1,500 sq ft, 26.67%)');
    expect(partText('DUKE', { parts: [{ accountId: 'a', cents: 1, note: 'toner' }, { accountId: 'b', cents: 1 }] }, 0)).toBe('DUKE (toner)');
  });
});
