import { CATEGORIES, accountFor, freeNumber, suggestCategory } from './bank-categories';

const acct = (accountNumber: string, name: string, accountType = 'EXPENSE') => ({ id: accountNumber, accountNumber, name, accountType, isActive: true });
const category = (key: string) => CATEGORIES.find((c) => c.key === key)!;

describe('category suggestions', () => {
  it('reads direction from the line, not from the text or the sign', () => {
    expect(suggestCategory('GITHUB INC', 'DEBIT')).toBe('software');
    expect(suggestCategory('GITHUB INC', 'CREDIT')).toBeUndefined();
    expect(suggestCategory('STRIPE PAYOUT', 'CREDIT')).toBe('service-revenue');
    expect(suggestCategory('STRIPE PAYOUT', 'DEBIT')).toBeUndefined();
  });

  it('leaves transfers, loans and unknown lines to a person', () => {
    for (const text of ['ONLINE TRANSFER TO SAV', 'LOAN PAYMENT', 'BRANCH ACCT XFR DEP', 'ZZZ UNKNOWN']) {
      expect(suggestCategory(text, 'DEBIT')).toBeUndefined();
      expect(suggestCategory(text, 'CREDIT')).toBeUndefined();
    }
  });

  it('finds accounts by name, whatever number the company gave them', () => {
    const chart = [acct('6100', 'Salaries and Wages'), acct('6500', 'Insurance'), acct('6600', 'Professional Fees')];
    expect(accountFor(category('insurance'), chart)?.accountNumber).toBe('6500');
    expect(accountFor(category('professional'), chart)?.accountNumber).toBe('6600');
    expect(accountFor(category('software'), chart)).toBeUndefined();
    expect(accountFor(category('insurance'), [acct('4000', 'Insurance', 'REVENUE')])).toBeUndefined();
  });

  it('never reuses a taken number', () => {
    expect(freeNumber('6410', [{ accountNumber: '6410' }, { accountNumber: '6411' }])).toBe('6412');
  });

  it('uses distinct keys and starting numbers', () => {
    expect(new Set(CATEGORIES.map((c) => c.key)).size).toBe(CATEGORIES.length);
    expect(new Set(CATEGORIES.map((c) => c.number)).size).toBe(CATEGORIES.length);
  });
});
