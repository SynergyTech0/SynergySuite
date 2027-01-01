import { matchRules } from './match-rules';
import { TaxLibraryClient } from './tax-library.client';
import { TaxLibraryService } from './tax-library.service';

const expense = (name: string) => matchRules({ name, accountType: 'EXPENSE' });
const rules = {
  written: '2026-12-29',
  rules: [
    { key: 'meals', label: 'Business meals', treatment: 'Half.', proof: ['Receipt'], forms: [], authorities: [{ cite: '26 U.S.C. 274(n)', found: true, source_url: 'https://law.example.com/274', current_as_of: '2026-12-17' }, { cite: 'gone', found: false }, { cite: 'odd', source_url: 'javascript:alert(1)' }] },
    { key: 'general', label: 'Ordinary expense', treatment: 'Full.', proof: [], forms: [], authorities: [] },
  ],
};

function answer(routes: Record<string, unknown>, seen: { url: string; key?: string }[] = []) {
  return jest.spyOn(global, 'fetch').mockImplementation(async (url: any, init: any) => {
    seen.push({ url: String(url), key: init?.headers?.Authorization });
    const path = new URL(String(url)).pathname;
    if (!(path in routes)) throw new Error('connect refused');
    return new Response(JSON.stringify(routes[path]), { status: 200 });
  });
}

beforeEach(() => {
  process.env.BOOKS_TAX_LIBRARY_URL = 'http://library.example/';
  process.env.BOOKS_TAX_LIBRARY_KEY = 'made-up-key-for-tests';
});
afterEach(() => {
  jest.restoreAllMocks();
  jest.useRealTimers();
  delete process.env.BOOKS_TAX_LIBRARY_URL;
  delete process.env.BOOKS_TAX_LIBRARY_KEY;
});

describe('matching accounts to rules', () => {
  it.each([
    ['Travel and Entertainment', ['travel', 'meals', 'entertainment']],
    ['Professional Fees', ['general', 'contractors']],
    ['Meals & Entertainment', ['meals', 'entertainment']],
    ['Payroll Taxes Expense', ['payroll_tax']],
    ['Salaries and Wages', ['wages']],
    ['Contractors & Payroll', ['wages', 'contractors']],
    ['Contractors & Freelancers', ['contractors']],
    ['Employee Benefits', ['benefits']],
    ['Cloud Infrastructure & Hosting', ['general', 'software_dev']],
    ['Software & Subscriptions', ['general', 'software_dev']],
    ['AI & Data Services', ['general', 'software_dev']],
    ['Rent Expense', ['rent']],
    ['Rent & Lease', ['rent']],
    ['Interest Expense', ['interest']],
    ['Taxes & Licenses', ['taxes']],
    ['Charitable Contributions', ['charity']],
    ['Depreciation Expense', ['equipment']],
    ['Equipment & Hardware', ['equipment']],
    ['Vehicle & Fuel', ['vehicle']],
    ['Advertising and Marketing', ['advertising']],
    ['Cost of Goods Sold', ['cogs']],
    ['Bank Fees', ['general']],
    ['Office Supplies', ['general']],
    ['Utilities', ['general']],
    ['Insurance', ['general']],
    ['Something Else Entirely', ['general']],
  ])('%s', (name, keys) => expect(expense(name)).toEqual(keys));

  it('leaves cash, cards and plain equity alone', () => {
    expect(matchRules({ name: 'Checking Account', accountType: 'ASSET' })).toEqual([]);
    expect(matchRules({ name: 'Credit Card', accountType: 'LIABILITY' })).toEqual([]);
    expect(matchRules({ name: 'Common Stock', accountType: 'EQUITY' })).toEqual([]);
    expect(matchRules({ name: "Owner's Draws", accountType: 'EQUITY' })).toEqual(['personal']);
    expect(matchRules({ name: 'Computers', accountType: 'ASSET', accountSubtype: 'FIXED_ASSET' })).toEqual(['equipment']);
    expect(matchRules({ name: 'Service Revenue', accountType: 'REVENUE' })).toEqual(['income']);
  });
});

describe('reading the library', () => {
  it('asks once, sends nothing about the company, and drops missing or unsafe links', async () => {
    const seen: { url: string; key?: string }[] = [];
    answer({ '/ai/rules': rules }, seen);
    const client = new TaxLibraryClient();
    const { value, stale } = await client.rules();
    await client.rules();
    expect(stale).toBe(false);
    expect(seen).toEqual([{ url: 'http://library.example/ai/rules', key: 'Bearer made-up-key-for-tests' }]);
    expect(value!.rules[0].authorities.map((a) => [a.cite, a.source_url])).toEqual([
      ['26 U.S.C. 274(n)', 'https://law.example.com/274'],
      ['odd', undefined],
    ]);
  });

  it('keeps the last copy when the library goes away, and waits before asking again', async () => {
    jest.useFakeTimers({ doNotFake: ['nextTick', 'setImmediate'] });
    answer({ '/ai/rules': rules });
    const client = new TaxLibraryClient();
    await client.rules();
    jest.restoreAllMocks();
    const down = answer({});
    jest.advanceTimersByTime(61 * 60_000);
    expect(await client.rules()).toMatchObject({ stale: true, value: { rules: [{ key: 'meals' }, { key: 'general' }] } });
    await client.rules();
    expect(down).toHaveBeenCalledTimes(1);
  });

  it('is off without an address and a key', async () => {
    delete process.env.BOOKS_TAX_LIBRARY_KEY;
    const spy = answer({ '/ai/rules': rules });
    const prisma: any = { account: { findMany: jest.fn() } };
    expect(await new TaxLibraryService(prisma, new TaxLibraryClient()).forCompany('o1')).toEqual({ status: 'off', rules: [], accounts: {} });
    expect(spy).not.toHaveBeenCalled();
  });

  it('fits rules to the company accounts, and says so when it is down with no copy', async () => {
    const prisma: any = { account: { findMany: jest.fn(async () => [{ id: 'a', name: 'Meals', accountType: 'EXPENSE', accountSubtype: null }, { id: 'b', name: 'Cash', accountType: 'ASSET', accountSubtype: null }]) } };
    answer({ '/ai/rules': rules });
    expect(await new TaxLibraryService(prisma, new TaxLibraryClient()).forCompany('o1')).toMatchObject({ status: 'ok', reviewedByAccountant: false, accounts: { a: ['meals'] } });
    jest.restoreAllMocks();
    answer({});
    expect(await new TaxLibraryService(prisma, new TaxLibraryClient()).forCompany('o1')).toMatchObject({ status: 'down', rules: [], accounts: { a: ['meals'] } });
  });

  it('asks for the state rate when a question is about one', async () => {
    const seen: { url: string }[] = [];
    const hit = (citation: string) => ({ id: citation, citation, title: '', state: 'NC', source_url: 'https://law.example.com/x', current_as_of: '2026-12-29', text: 'text' });
    answer({ '/ai/search': { searched: ['US', 'NC'], results: [hit('wrong section')] }, '/ai/rates': { rates: [{ sections: [hit('right section')] }] }, '/ai/read': hit('wrong section') }, seen);
    const hits = await new TaxLibraryClient().find('What is the corporate tax rate in North Carolina?');
    expect(hits.map((h) => h.citation)).toEqual(['right section', 'wrong section']);
    expect(seen.some((s) => s.url.includes('/ai/rates?state=NC'))).toBe(true);
  });

  it('reads the subsection the library points to, once', async () => {
    const seen: { url: string }[] = [];
    const hit = (citation: string, more = {}) => ({ id: citation, citation, title: '', state: 'US', source_url: 'https://law.example.com/x', current_as_of: '2026-12-29', ...more });
    answer(
      {
        '/ai/search': { searched: ['US'], results: [hit('26 U.S.C. § 41(h)', { read: '26 U.S.C. 41(h)(3)', excerpt: 'short' })] },
        '/ai/read': hit('26 U.S.C. § 41(h)', { starts_at: '(h)(3)', text: 'the small business rule' }),
      },
      seen,
    );
    const hits = await new TaxLibraryClient().find('Does the research credit cut payroll tax?');
    expect(hits.map((h) => [h.citation, h.text])).toEqual([['26 U.S.C. § 41(h)(3)', 'the small business rule']]);
    expect(seen.some((s) => decodeURIComponent(s.url).replace(/\+/g, ' ').endsWith('/ai/read?cite=26 U.S.C. 41(h)(3)'))).toBe(true);
  });
});
