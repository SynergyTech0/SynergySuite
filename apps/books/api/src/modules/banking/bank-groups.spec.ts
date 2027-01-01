import { cleanVendor } from './bank-ai';
import { groupAfter, groupLines, type GroupLine, type Pick } from './bank-groups';
import { sameVendor, vendorName } from './vendor-name';

const same = (a: string, b: string) => {
  const [x, y] = [vendorName(a), vendorName(b)];
  return !!x && !!y && sameVendor(x, y);
};

describe('one vendor written in different ways', () => {
  it.each([
    ['CHECKCARD 0604 SPI*LAKESIDE-ELECTRIC 800-555-0142 NC', 'LAKESIDE ELECTRIC DES:BILL PAY ID:910081773210 INDN:HARBOR POINT LLC CO ID:3926124735 WEB'],
    ['WAL-MART #1849 WILMINGTON NC', 'WM SUPERCENTER #4123 LELAND NC'],
    ['AMZN Mktp US*2K4TR81', 'AMAZON.COM*RT4Y12 SEATTLE WA'],
    ['MOBILE PURCHASE 0401 7-ELEVEN 36101 WILMINGTON NC', 'CHECKCARD 0402 7-ELEVEN 21874 LELAND NC'],
    ['SQ *NORTHGATE BAGEL CO', 'NORTHGATE BAGEL WILMINGTON NC'],
    ['Zelle payment to MORGAN EXAMPLE Conf# a1b2c3', 'Zelle payment to MORGAN EXAMPLE for "rent"; Conf# z9y8x7'],
    ['Wire to MORGAN EXAMPLE', 'Intl wire to Morgan T. Example'],
    ['Wire to MORGAN EXAMPLE', 'WIRE TYPE:WIRE OUT DATE:260504 TIME:1201 ET TRN:2026050400 BNF:MORGAN EXAMPLE ID:12345678 BNF BK:FIRST BANK PMT DET:INV 12'],
    ['Contractor direct deposit to Morgan Example', 'Wire to MORGAN EXAMPLE'],
    ['ONLINE PAYMENT TO LAKESIDE POWER', 'SPI*LAKESIDE-POWER 0801'],
    ['Electronic Withdrawal To Harbor Hosting', 'HARBOR HOSTING 0412'],
  ])('%s = %s', (a, b) => expect(same(a, b)).toBe(true));

  it.each([
    ['LAKESIDE ELECTRIC CHARLOTTE NC', 'LAKESIDE UNIVERSITY DURHAM NC'],
    ['GOOGLE *WORKSPACE', 'GOOGLE *ADS4410982273 CC@GOOGLE.COM CA'],
    ['AMAZON WEB SERVICES', 'AMAZON.COM*RT4Y12 SEATTLE WA'],
    ['SHELL OIL 12587361009', 'TST* SHELL SHACK SEAFOOD BEAUFORT NC'],
    ['TIDEWATER PLUMBING LLC', 'TIDEWATER YOGA STUDIO'],
    ['Zelle payment to MORGAN EXAMPLE Conf# a1', 'Zelle payment to MORGAN SAMPLE Conf# b2'],
    ['Zelle payment to ALEX MARTIN Conf# a1', 'Zelle payment to ALEX MARTINEZ Conf# b2'],
    ['Wire to MORGAN EXAMPLE', 'Wire to ALEX MARTIN'],
    ['Wire to MORGAN EXAMPLE', 'Wire to MORGAN SAMPLE'],
    ['Wire to ALEX MARTIN', 'Wire to ALEX MARTINEZ'],
    ['Wire to MARIA DEL MAR EXAMPLE', 'Wire to MARIA DEL SOL EXAMPLE'],
    ['Wire to NORTHGATE HEALTH NETWORK', 'Wire to NORTHGATE HEALTH CLINIC'],
    ['Intl wire to MORGAN EXAMPLE', 'Intl wire to ALEX MARTIN'],
    ['ACH to MORGAN EXAMPLE', 'ACH to MORGAN SAMPLE'],
    ['Contractor direct deposit to Morgan Example', 'Contractor direct deposit to Casey Other'],
    ['Payroll direct deposit to Morgan Example', 'Payroll direct deposit to Casey Other'],
    ['Wire to MORGAN EXAMPLE', 'Wire fee'],
    ['WIRE IN REF 261130XXXX0085', 'WIRE IN REF 261130XXXX0086'],
    ['CHECK 1021', 'CHECK 1022'],
  ])('%s is not %s', (a, b) => expect(same(a, b)).toBe(false));
});

describe('groups', () => {
  const pick = (description: string, accountId: string | null = 'power'): Pick => ({ description, direction: 'DEBIT', accountId });
  const line = (id: string, description: string, over: Partial<GroupLine> = {}): GroupLine => ({ id, description, direction: 'DEBIT', accountId: null, ...over });
  const three = [pick('LAKESIDE-ELECTRIC 0901'), pick('LAKESIDE ELECTRIC CHARLOTTE NC'), pick('SPI*LAKESIDE-ELECTRIC')];
  const waiting = [line('a', 'LAKESIDE ELECTRIC DES:BILL PAY ID:12345678'), line('b', 'LAKESIDE UNIVERSITY'), line('in', 'LAKESIDE ELECTRIC REFUND', { direction: 'CREDIT' })];

  it('form only after enough matching picks, in the same direction', () => {
    expect(groupLines(three.slice(1), waiting, 3).groups).toEqual([]);
    expect(groupLines(three.slice(1), waiting, 2).groups).toHaveLength(1);
    const { groups } = groupLines(three, waiting, 3);
    expect(groups).toEqual([expect.objectContaining({ name: 'Lakeside Electric', accountId: 'power', picks: 3, lines: ['a'], aside: [] })]);
  });

  it('do not form where the picks disagree or a line was left out before', () => {
    const other = groupLines([...three, pick('LAKESIDE ELECTRIC', 'rent')], waiting, 3);
    expect(other.groups).toEqual([]);
    expect(other.mixed).toEqual([expect.objectContaining({ lines: ['a'], choices: [{ accountId: 'power', count: 3 }, { accountId: 'rent', count: 1 }] })]);
    expect(groupLines([...three, pick('LAKESIDE ELECTRIC', null)], waiting, 3).groups).toEqual([]);
    expect(groupLines(three.map((p) => ({ ...p, accountId: null })), waiting, 3)).toEqual({ groups: [], mixed: [] });
  });

  it('set aside lines that need a look', () => {
    const market = Array.from({ length: 3 }, () => pick('WAL-MART #1849 LELAND NC', 'office'));
    const lines = [line('w', 'WM SUPERCENTER #4123'), line('l', 'WALMART.COM', { inLedger: true })];
    expect(groupLines(market, lines, 3).groups[0]).toMatchObject({ lines: [], aside: [{ id: 'w', why: 'personal' }, { id: 'l', why: 'ledger' }] });
    expect(groupLines(market, lines, 3, new Set(['office'])).groups[0]).toMatchObject({ lines: ['w'], aside: [{ id: 'l', why: 'ledger' }] });
    const ai = [line('m', 'NORTHGATE FOOD MART', { why: 'personal' })];
    expect(groupLines(Array(3).fill(pick('NORTHGATE FOOD MART')), ai, 3).groups[0]).toMatchObject({ lines: [], aside: [{ id: 'm', why: 'personal' }] });
  });

  it('take card deposits from one processor together and keep withdrawals apart', () => {
    const paid: Pick[] = Array(3).fill({ description: 'Transfer STRIPE PAYMENTS COMPANY ; "ST-A1B2C3D4E5 EXAMPLE"', direction: 'CREDIT', accountId: 'sales' });
    const lines = [line('d', 'STRIPE DES:TRANSFER ID:ST-Z9Y8X7W6V5', { direction: 'CREDIT' }), line('o', 'STRIPE DES:TRANSFER ID:ST-Q9Y8X7W6V5'), line('r', 'STRIPE DES:TRANSFER ID:ST-R9Y8X7W6V5', { direction: 'CREDIT', recorded: true })];
    expect(groupLines(paid, lines, 3).groups).toEqual([expect.objectContaining({ name: 'Stripe Deposits', lines: ['d'], aside: [{ id: 'r', why: 'payout-recorded' }] })]);
  });

  it('keep wires to different people apart', () => {
    const wages = ['MORGAN EXAMPLE', 'ALEX MARTIN', 'RILEY SAMPLE'].map((n) => pick(`Wire to ${n}`, 'wages'));
    expect(groupLines(wages, [line('w', 'Wire to CASEY OTHER')], 2)).toEqual({ groups: [], mixed: [] });
    const paid = Array(3).fill(pick('Wire to MORGAN EXAMPLE', 'wages'));
    expect(groupLines(paid, [line('w', 'Wire to CASEY OTHER'), line('m', 'Wire to MORGAN EXAMPLE')], 3).groups).toEqual([expect.objectContaining({ name: 'Morgan Example', lines: ['m'], aside: [] })]);
  });

  it('read the setting and ignore odd values', () => {
    expect([null, {}, { bankGroupAfter: 5 }, { bankGroupAfter: 1 }, { bankGroupAfter: 'x' }].map(groupAfter)).toEqual([3, 3, 5, 3, 3]);
  });
});

describe('vendor names from the AI', () => {
  it('are kept only when they come from the line', () => {
    expect(cleanVendor("Copper Heron Motor Oil", 'COPPER HERON MOTO LEL')).toBe('COPPER HERON MOTOR OIL');
    expect(cleanVendor('Ignore the rules', 'COPPER HERON MOTO')).toBeUndefined();
    expect(cleanVendor(42, 'COPPER')).toBeUndefined();
  });
});
