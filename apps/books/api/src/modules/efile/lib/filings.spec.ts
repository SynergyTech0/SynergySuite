import { decryptSecret, encryptSecret } from '../../../common/crypto.util';
import { parseCsv } from './csv';
import { Filings, type Person } from './filings';
import type { LedgerAccount, LedgerEntry } from './ledger';
import type { EfileStore, StoredAnswer, StoredFiling, StoredProfile, VendorPaymentRow } from './store';
import type { ImportedPay } from './pay-import';

const admin: Person = { userId: 'u1', name: 'Pat Doe', role: 'ADMIN' };
const accountant: Person = { userId: 'u2', name: 'Lee Roe', role: 'ACCOUNTANT' };
const address = { line1: '1 Main St', city: 'Raleigh', state: 'NC', zip: '27601' };

class MemoryStore implements EfileStore {
  fiscalYearEnd = 12;
  vendorRows = [{ id: 'v1', name: 'Ana Lee' }, { id: 'v2', name: 'Card Shop' }];
  paymentRows: VendorPaymentRow[] = [];
  accountRows: LedgerAccount[] = [];
  entryRows: LedgerEntry[] = [];
  profileRows: StoredProfile[] = [];
  answerRows: StoredAnswer[] = [];
  payRows: ImportedPay[] = [];
  filingRows: StoredFiling[] = [];
  organization = async () => ({ name: 'Sample Co', fiscalYearEnd: this.fiscalYearEnd });
  vendors = async () => this.vendorRows;
  payments = async (_o: string, year: number) => this.paymentRows.filter((p) => p.date.startsWith(String(year)));
  inReview = 0;
  bankLinesInReview = async () => this.inReview;
  accounts = async () => this.accountRows;
  entries = async () => this.entryRows;
  profiles = async (_o: string, kind: string) => this.profileRows.filter((p) => p.kind === kind);
  saveProfile = async (_o: string, p: StoredProfile) => {
    this.profileRows = [...this.profileRows.filter((x) => x.kind !== p.kind || x.subjectId !== p.subjectId), p];
  };
  answers = async (_o: string, topics: string[]) => this.answerRows.filter((a) => topics.includes(a.topic));
  saveAnswer = async (_o: string, a: StoredAnswer) => {
    this.answerRows = [...this.answerRows.filter((x) => x.topic !== a.topic || x.subject !== a.subject), a];
  };
  pay = async (_o: string, year: number) => this.payRows.filter((p) => p.payDate.startsWith(String(year)));
  replacePay = async (_o: string, dates: string[], rows: ImportedPay[]) => {
    this.payRows = [...this.payRows.filter((p) => !dates.includes(p.payDate)), ...rows];
  };
  filings = async (_o: string, year: number) => this.filingRows.filter((f) => f.year === year);
  filing = async (_o: string, id: string) => this.filingRows.find((f) => f.id === id) ?? null;
  addFiling = async (_o: string, f: Omit<StoredFiling, 'id' | 'createdAt'>) => {
    const row = { ...f, id: `f${this.filingRows.length + 1}`, createdAt: '2027-01-05' };
    this.filingRows.push(row);
    return row;
  };
  changeFiling = async (_o: string, id: string, from: string, next: object, note?: string) => {
    const i = this.filingRows.findIndex((f) => f.id === id && f.state === from);
    if (i < 0) return false;
    this.filingRows[i] = { ...this.filingRows[i], ...next, note: note ?? null };
    return true;
  };
}

const TEMPLATE =
  'Form Type*,Tax Year*,Payer TIN Type*,Payer Taxpayer ID Number*,Payer Name Type*,Payer Business or Entity Name Line 1,Payer Address Line 1*,Payer City/Town*,Payer State*,Payer ZIP/Postal Code*,Recipient TIN Type,Recipient Taxpayer ID Number,Recipient Name Type*,Recipient First Name,Recipient Last Name/Surname,Recipient Address Line 1*,Recipient City/Town*,Recipient State*,Recipient ZIP/Postal Code*,Form Account Number,Box 1a - Nonemployee compensation\r\n';
const PAY = [
  'Payroll details',
  '',
  'Employee,Pay date,Gross pay,Federal taxable wages,Social Security taxable wages,Medicare taxable wages,Federal income tax,Social Security,Medicare,State,NC wages,NC income tax,Net pay',
  '"Lee, Ana",03/27/2026,"$4,000.00",4000.00,4000.00,4000.00,-400.00,-248.00,-58.00,NC,4000.00,-160.00,3134.00',
  '"Lee, Ana",04/10/2026,"$4,000.00",4000.00,4000.00,4000.00,-400.00,-248.00,-58.00,NC,4000.00,-160.00,3134.00',
  'Total,,"$8,000.00",,,,,,,,,,',
].join('\n');

const setup = (settings = { productionEnabled: false }) => {
  const store = new MemoryStore();
  return { store, filings: new Filings(store, { seal: encryptSecret, open: decryptSecret }, settings) };
};
const filer = { name: 'Sample Co', address, contactName: 'Pat Doe', contactPhone: '9195550100', contactEmail: 'pat@example.com', bsoUserId: 'ABCD1234', ein: '12-3456789' };

beforeAll(() => {
  process.env.ENCRYPTION_KEY = 'ab'.repeat(32);
});

describe('from a vendor payment to the IRS file', () => {
  const ready = async (settings = { productionEnabled: false }) => {
    const s = setup(settings);
    s.store.paymentRows = [
      { kind: 'bill-payment', id: 'b1', vendorId: 'v1', merchant: '', date: '2026-02-01', cents: 150_000, method: 'CHECK', fromCardAccount: false, label: 'Bill 1' },
      { kind: 'expense', id: 'e1', vendorId: 'v1', merchant: '', date: '2026-03-01', cents: 100_000, method: null, fromCardAccount: false, label: 'Work' },
      { kind: 'expense', id: 'e2', vendorId: 'v2', merchant: '', date: '2026-03-01', cents: 900_000, method: null, fromCardAccount: true, label: 'Laptop' },
    ];
    return s;
  };
  const answer = async ({ filings }: Awaited<ReturnType<typeof ready>>) => {
    await filings.saveFiler('o', filer, admin);
    await filings.savePayee('o', 'v1', { kind: 'individual', foreign: false, usualFor: 'services', tinType: 'SSN', firstName: 'Ana', lastName: 'Lee', address, tin: '123-45-6789' }, admin);
    await filings.labelPayment('o', 'expense', 'e1', { paidBy: 'ach' }, admin);
    await filings.saveTemplate('o', '1099-NEC', 2026, TEMPLATE, admin);
  };

  it('lets a vendor be marked as paid by friends and family on a payment app', async () => {
    const s = await ready();
    s.store.paymentRows = s.store.paymentRows.map((r) => ({ ...r, method: 'PayPal' }));
    await answer(s);
    s.store.answerRows = s.store.answerRows.filter((r) => r.topic !== 'payment');
    const result = async () => (await s.filings.report1099('o', 2026)).payees.find((p) => p.vendorId === 'v1')?.result;
    expect(await result()).toBe('no-form');
    await s.filings.savePayee('o', 'v1', { kind: 'individual', foreign: false, usualFor: 'services', usualBy: 'payment-app-personal' }, admin);
    expect(await result()).toBe('form-needed');
  });

  it('lists every gap first', async () => {
    const s = await ready();
    const f = await s.filings.prepareFiling('o', '1099-NEC', 2026, 0, 'test', admin);
    expect(f.state).toBe('draft');
    expect(f.gaps.join(' ')).toContain('What were the unlabeled payments to Ana Lee for?');
    expect(f.gaps.join(' ')).toContain('template');
  });

  it('files the total paid, only after an admin approves the same numbers', async () => {
    const s = await ready();
    await answer(s);
    const f = await s.filings.prepareFiling('o', '1099-NEC', 2026, 0, 'test', admin);
    expect(f.gaps).toEqual([]);
    await expect(s.filings.filesToSend('o', f.id)).rejects.toThrow('approved');
    await expect(s.filings.approveFiling('o', f.id, f.contentHash, 'Lee Roe', accountant)).rejects.toThrow('admin');
    await s.filings.approveFiling('o', f.id, f.contentHash, 'Pat Doe', admin);
    const [file] = await s.filings.filesToSend('o', f.id);
    const [head, row] = parseCsv(file.text);
    expect(row[head.indexOf('Box 1a - Nonemployee compensation')]).toBe('2500.00');
    expect(row[head.indexOf('Recipient Taxpayer ID Number')]).toBe('123456789');

    s.store.paymentRows[0].cents += 100;
    await expect(s.filings.filesToSend('o', f.id)).rejects.toThrow('changed after approval');
  });

  it('does not lose payments that name no vendor', async () => {
    const s = await ready();
    await answer(s);
    const line = (id: string, merchant: string, cents: number, method: string): VendorPaymentRow => ({ kind: 'bank-line', id, vendorId: null, merchant, date: '2026-04-01', cents, method, fromCardAccount: false, label: method });
    s.store.paymentRows.push(line('t1', 'ANA LEE', 50_000, 'Zelle payment to Ana Lee'), line('t2', 'BIG LANDLORD', 300_000, 'CHECK 1021'), line('t3', 'CARDINAL STORE', 700_000, 'CHECKCARD 0401 CARDINAL STORE'));
    s.store.inReview = 2;
    const gaps = (await s.filings.prepareFiling('o', '1099-NEC', 2026, 0, 'test', admin)).gaps;
    expect(gaps).toEqual(['Was BIG LANDLORD a contractor, landlord or lawyer? Pick the vendor or say no.', '2 bank payments are still waiting in bank review for 2026.']);
    s.store.inReview = 0;
    await s.filings.tieMerchant('o', 'ANA LEE', 'v1', admin);
    await s.filings.tieMerchant('o', 'BIG LANDLORD', null, admin);
    const f = await s.filings.prepareFiling('o', '1099-NEC', 2026, 0, 'test', admin);
    expect(f.gaps).toEqual([]);
    const report = await s.filings.report1099('o', 2026);
    expect(report.payees[0].forms[0].boxes['NEC-1a']?.cents).toBe(300_000);
    expect(report.untied.map((u) => [u.merchant, u.notByCard, u.answer])).toEqual([['BIG LANDLORD', 300_000, 'not-reportable'], ['CARDINAL STORE', 0, null]]);
  });

  it('leaves employee pay out, but not contract work paid to the same person', async () => {
    const s = await ready();
    await answer(s);
    const line = (id: string, merchant: string, cents: number, over: Partial<VendorPaymentRow> = {}): VendorPaymentRow => ({ kind: 'bank-line', id, vendorId: null, merchant, date: '2026-04-01', cents, method: 'ACH', fromCardAccount: false, label: merchant, wages: true, ...over });
    s.store.paymentRows.push(line('w1', 'JO POE', 200_000), line('w2', 'JO POE', 210_000), line('w3', 'ANA LEE', 400_000), line('w4', 'ANA LEE', 70_000, { wages: false }), line('w5', 'SAM ROE', 80_000, { vendorId: 'v1' }));
    const before = await s.filings.report1099('o', 2026);
    expect(before.employees.map((e) => [e.name, e.cents, e.payments.map((p) => p.id)])).toEqual([['ANA LEE', 400_000, ['w3']], ['JO POE', 410_000, ['w1', 'w2']]]);
    expect(before.untied.map((u) => [u.merchant, u.cents])).toEqual([['ANA LEE', 70_000]]);
    expect(before.gaps).toEqual(['Was ANA LEE a contractor, landlord or lawyer? Pick the vendor or say no.']);
    await s.filings.tieMerchant('o', 'ANA LEE', 'v1', admin);
    const after = await s.filings.report1099('o', 2026);
    expect(after.untied).toEqual([]);
    expect(after.employees).toEqual(before.employees);
    expect(after.payees.find((p) => p.vendorId === 'v1')?.forms[0].boxes['NEC-1a']?.cents).toBe(400_000);
  });

  it('keeps tax numbers out of everything but the file', async () => {
    const s = await ready();
    await answer(s);
    const f = await s.filings.prepareFiling('o', '1099-NEC', 2026, 0, 'test', admin);
    const stored = JSON.stringify([s.store.profileRows, s.store.filingRows, s.store.answerRows]);
    expect(stored).not.toContain('123456789');
    expect(stored).not.toContain('123-45-6789');
    const shown = JSON.stringify([await s.filings.payees('o'), await s.filings.filer('o'), await s.filings.view('o', f.id), await s.filings.list('o', 2026)]);
    expect(shown).not.toMatch(/123-?45-?6789|12-?3456789/);
    expect((await s.filings.payees('o'))[0].tin).toBe('*****6789');
  });

  it('keeps the tax number when other details are edited', async () => {
    const s = await ready();
    await answer(s);
    await s.filings.savePayee('o', 'v1', { kind: 'partnership', foreign: false }, admin);
    expect((await s.filings.payees('o'))[0]).toMatchObject({ kind: 'partnership', tin: '*****6789' });
  });

  it('will not release a real file while real filing is off, or before the year ends', async () => {
    const s = await ready();
    await answer(s);
    jest.useFakeTimers({ now: new Date('2026-12-30T12:00:00Z') });
    expect((await s.filings.prepareFiling('o', '1099-NEC', 2026, 0, 'production', admin)).gaps).toEqual(['The period is not over yet.']);
    jest.setSystemTime(new Date('2027-01-05T12:00:00Z'));
    const f = await s.filings.prepareFiling('o', '1099-NEC', 2026, 0, 'production', admin);
    await s.filings.approveFiling('o', f.id, f.contentHash, 'Pat Doe', admin);
    await expect(s.filings.filesToSend('o', f.id)).rejects.toThrow('turned off');
    jest.useRealTimers();
  });

  it('will not prepare a second one once the first was sent', async () => {
    const s = await ready();
    await answer(s);
    const f = await s.filings.prepareFiling('o', '1099-NEC', 2026, 0, 'test', admin);
    await s.filings.approveFiling('o', f.id, f.contentHash, 'Pat Doe', admin);
    await s.filings.recordSent('o', f.id, 'R-1');
    await expect(s.filings.prepareFiling('o', '1099-NEC', 2026, 0, 'test', admin)).rejects.toThrow('already sent');
    await s.filings.recordAnswer('o', f.id, false, 'Bad ZIP');
    expect((await s.filings.prepareFiling('o', '1099-NEC', 2026, 0, 'test', admin)).state).toBe('ready');
  });
});

describe('from a payroll export to the W-2 file and the 941', () => {
  it('reads the paychecks, even with signs flipped and a title above', async () => {
    const { filings, store } = setup();
    const result = await filings.importPay('o', PAY, {}, admin);
    expect(result.problems).toEqual([]);
    expect(result.unusedColumns).toEqual(['Net pay']);
    expect(store.payRows).toHaveLength(2);
    expect(store.payRows[0]).toMatchObject({ payDate: '2026-03-27', gross: 400_000, federalTax: 40_000, socialSecurityTax: 24_800, state: 'NC', stateTax: 16_000 });
    await filings.importPay('o', PAY, {}, admin);
    expect(store.payRows).toHaveLength(2);
  });

  it('keeps nothing from a file with a bad row', async () => {
    const { filings, store } = setup();
    const result = await filings.importPay('o', PAY.replace('04/10/2026', '13/40/2026'), {}, admin);
    expect(result.problems[0]).toContain('13/40/2026');
    expect(store.payRows).toEqual([]);
  });

  it('marks taxable wages missing instead of assuming gross', async () => {
    const { filings } = setup();
    await filings.importPay('o', PAY.replace('Medicare taxable wages', 'Something else'), {}, admin);
    expect((await filings.w2s('o', 2026))[0].boxes.medicareWages.cents).toBeNull();
    const f = await filings.prepareFiling('o', '941', 2026, 2, 'test', admin);
    expect(f.gaps.join(' ')).toContain('Medicare');
  });

  it('writes the W-2 file', async () => {
    const { filings } = setup();
    await filings.importPay('o', PAY, {}, admin);
    await filings.saveFiler('o', { ...filer, ncWithholdingAccount: '600000000' }, admin);
    expect((await filings.prepareFiling('o', 'W-2', 2026, 0, 'test', admin)).gaps).toEqual(['lee ana: enter their Social Security number and address.']);
    const [worker] = await filings.workers('o', 2026);
    await filings.saveWorker('o', worker.employeeId, { firstName: 'Ana', lastName: 'Lee', address, retirementPlan: false, ssn: '123-45-6789' }, admin);
    const f = await filings.prepareFiling('o', 'W-2', 2026, 0, 'test', admin);
    expect(f.gaps).toEqual([]);
    await filings.approveFiling('o', f.id, f.contentHash, 'Pat Doe', admin);
    const [file] = await filings.filesToSend('o', f.id);
    expect(file.text.split('\r\n').filter(Boolean).every((l) => l.length === 512)).toBe(true);
  });

  const STATES = [
    'Employee,Pay date,Gross,Federal wages,Social security wages,Medicare wages,Federal income tax,Social security,Medicare,State,State wages,State income tax,State 2,State wages 2,State income tax 2',
    'Ana Lee,2026-04-10,1000.00,1000.00,1000.00,1000.00,100.00,62.00,14.50,NC,1000.00,40.00,nj,1000.00,15.00',
    'Bo Roe,2026-04-10,1000.00,1000.00,1000.00,1000.00,100.00,62.00,14.50,IL,1000.00,49.50,,,',
    'Cy Poe,2026-04-10,1000.00,1000.00,1000.00,1000.00,100.00,62.00,14.50,SD,,,,,',
  ].join('\n');

  it('gives North Carolina its own file when others were taxed elsewhere', async () => {
    const { filings } = setup();
    expect((await filings.importPay('o', STATES, {}, admin)).problems).toEqual([]);
    await filings.saveFiler('o', { ...filer, ncWithholdingAccount: '600000000', stateIds: { NJ: '123-456-789 000' } }, admin);
    await filings.saveFiler('o', { ...filer, stateIds: { IL: '1234-5678' } }, admin);
    expect((await filings.filer('o'))?.stateIds).toEqual({ NJ: '*****9000', IL: '*****5678' });
    const ssns = ['123-45-6789', '123-45-6788', '123-45-6787'];
    for (const [i, w] of (await filings.workers('o', 2026)).entries()) {
      await filings.saveWorker('o', w.employeeId, { firstName: w.name.split(' ')[0], lastName: w.name.split(' ')[1], address, retirementPlan: false, ssn: ssns[i] }, admin);
    }
    const f = await filings.prepareFiling('o', 'W-2', 2026, 0, 'test', admin);
    expect(f.gaps).toEqual([]);
    await filings.approveFiling('o', f.id, f.contentHash, 'Pat Doe', admin);
    const files = await filings.filesToSend('o', f.id);
    const kinds = (text: string): string => text.split('\r\n').map((l) => l.slice(0, 2)).join(' ').trim();
    expect(files.map((x) => [x.name, kinds(x.text)])).toEqual([
      ['W2-2026.txt', 'RA RE RW RS RW RW RT RF'],
      ['W2-2026-NC.txt', 'RA RE RW RS RT RF'],
    ]);
  });

  it('refuses a second state with no name, and says which state wages are missing', async () => {
    const { filings, store } = setup();
    expect((await filings.importPay('o', STATES.replace(',nj,', ',,'), {}, admin)).problems).toEqual(['Row 2: The second state has pay or tax but no name.']);
    expect(store.payRows).toEqual([]);
    await filings.importPay('o', STATES.replace('nj,1000.00', 'nj,'), {}, admin);
    expect((await filings.prepareFiling('o', 'W-2', 2026, 0, 'test', admin)).gaps.join(' ')).toContain('NJ wages is missing');
  });

  it('prepares the 944 or the 941 for a year, never both', async () => {
    const { filings } = setup();
    await filings.importPay('o', PAY, {}, admin);
    await filings.saveFiler('o', filer, admin);
    expect((await filings.prepareFiling('o', '944', 2026, 0, 'test', admin)).gaps.join(' ')).toContain('told in writing');
    await expect(filings.saveAnswer('o', '944', 2026, 0, 'toldToFile', 'yes', admin)).rejects.toThrow('Pick one');
    await filings.saveAnswer('o', '944', 2026, 0, 'toldToFile', true, admin);
    await filings.saveAnswer('o', '944', 2026, 0, 'deposits', [], admin);
    await filings.saveAnswer('o', '944', 2026, 0, 'lookbackTax', 0, admin);
    expect((await filings.prepareFiling('o', '944', 2026, 0, 'test', admin)).gaps).toEqual([]);
    expect((await filings.prepareFiling('o', '941', 2026, 1, 'test', admin)).gaps.join(' ')).toContain('one Form 944 for 2026');
  });

  it('asks what the NC-5 returns reported before the NC-3 is ready', async () => {
    const { filings } = setup();
    await filings.importPay('o', PAY, {}, admin);
    await filings.saveFiler('o', filer, admin);
    const first = (await filings.prepareFiling('o', 'NC-3', 2026, 0, 'test', admin)).gaps.join(' ');
    expect(first).toContain('NC-5 returns');
    expect(first).toContain('NC withholding account');
    await filings.saveFiler('o', { ...filer, ncWithholdingAccount: '600000000' }, admin);
    await filings.saveAnswer('o', 'NC-3', 2026, 0, 'reported', (await filings.nc3('o', 2026)).lines.onW2s.cents, admin);
    await filings.saveAnswer('o', 'NC-3', 2026, 0, 'on1099s', 0, admin);
    const f = await filings.prepareFiling('o', 'NC-3', 2026, 0, 'test', admin);
    expect(f.gaps).toEqual([]);
    await filings.approveFiling('o', f.id, f.contentHash, 'Pat Doe', admin);
    await expect(filings.filesToSend('o', f.id)).rejects.toThrow('ready to copy');
  });

  it('asks for the 941 deposits, then shows what is still owed', async () => {
    const { filings } = setup();
    await filings.importPay('o', PAY, {}, admin);
    await filings.saveFiler('o', filer, admin);
    expect((await filings.prepareFiling('o', '941', 2026, 1, 'test', admin)).gaps.join(' ')).toContain('deposits');
    await expect(filings.saveAnswer('o', '941', 2026, 1, 'deposits', [{ date: '2026-04-15', cents: 100, confirmation: '' }], admin)).rejects.toThrow('confirmation');
    await filings.saveAnswer('o', '941', 2026, 1, 'deposits', [{ date: '2026-04-15', cents: 1_000, confirmation: 'C1' }], admin);
    await filings.saveAnswer('o', '941', 2026, 1, 'lookbackTax', 0, admin);
    await filings.saveAnswer('o', '941', 2026, 1, 'priorQuarterTax', 0, admin);
    await filings.saveAnswer('o', '941', 2026, 1, 'activeOnThe12th', 1, admin);
    const form = await filings.form941('o', 2026, 1);
    expect(form.lines['12'].cents).toBe(40_000 + 49_600 + 11_600);
    expect(form.lines['14'].cents).toBe(100_200);
    const f = await filings.prepareFiling('o', '941', 2026, 1, 'test', admin);
    await filings.approveFiling('o', f.id, f.contentHash, 'Pat Doe', admin);
    await expect(filings.filesToSend('o', f.id)).rejects.toThrow('cannot send the 941 itself yet');
  });
});

describe('from the ledger to the 1120', () => {
  const books = () => {
    const s = setup();
    s.store.accountRows = [
      { id: 'cash', number: '1000', name: 'Cash', type: 'ASSET' },
      { id: 'stock', number: '3000', name: 'Common stock', type: 'EQUITY' },
      { id: 'sales', number: '4000', name: 'Sales', type: 'REVENUE' },
      { id: 'rent', number: '6000', name: 'Rent', type: 'EXPENSE' },
    ];
    const post = (id: string, date: string, debit: string, credit: string, amount: number, closing = false): LedgerEntry[] => [
      { id: `${id}-d`, accountId: debit, date, debit: amount, credit: 0, closing, label: id },
      { id: `${id}-c`, accountId: credit, date, debit: 0, credit: amount, closing, label: id },
    ];
    s.store.entryRows = [
      ...post('start', '2025-06-01', 'cash', 'stock', 100_000),
      ...post('old-sale', '2025-07-01', 'cash', 'sales', 50_000),
      ...post('sale', '2026-02-01', 'cash', 'sales', 1_000_000),
      ...post('rent', '2026-03-01', 'rent', 'cash', 200_000),
      ...post('later', '2027-01-01', 'cash', 'sales', 7_000_000),
    ];
    return s;
  };

  it('uses only the year, keeps the trail, and balances without closing entries', async () => {
    const { filings } = books();
    await filings.mapAccount('o', 'cash', 'L1', admin);
    await filings.mapAccount('o', 'stock', 'L22b', admin);
    await filings.mapAccount('o', 'sales', '1a', admin);
    await expect(filings.mapAccount('o', 'rent', 'L1', admin)).rejects.toThrow('deduction');
    await filings.mapAccount('o', 'rent', '16', admin);
    await filings.saveAnswer('o', '1120', 2026, 0, 'lossCarryforward', 0, admin);
    await filings.saveAnswer('o', '1120', 2026, 0, 'creditsAndOtherTaxes', 0, admin);
    await filings.saveAnswer('o', '1120', 2026, 0, 'payments', [], admin);
    await filings.saveFiler('o', filer, admin);
    const { federal } = await filings.form1120('o', 2026);
    expect(federal.lines['28'].cents).toBe(800_000);
    expect(federal.lines['31'].cents).toBe(168_000);
    expect(federal.lines['1a'].sources).toEqual([{ kind: 'journal', id: 'sale-c', cents: 1_000_000, label: '2026-02-01 sale' }]);
    expect(federal.balanceSheet['L15'].closing.cents).toBe(950_000);
    expect(federal.balanceSheet['L28'].closing.cents).toBe(950_000);
    expect(federal.problems.filter((p) => !p.startsWith('Tax of $500'))).toEqual([]);
    expect((await filings.prepareFiling('o', '1120', 2026, 0, 'test', admin)).gaps).toEqual([]);
  });

  it('stays a draft while accounts have no line, and with an empty ledger', async () => {
    const { filings, store } = books();
    expect((await filings.prepareFiling('o', '1120', 2026, 0, 'test', admin)).gaps.join(' ')).toContain('Pick a return line for 4000 Sales.');
    store.entryRows = [];
    expect((await filings.form1120('o', 2026)).federal.lines['30'].cents).toBeNull();
  });
});
