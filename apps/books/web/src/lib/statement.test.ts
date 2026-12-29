import { describe, it, expect } from 'vitest';
import { guessColumns, parseCsv, parseDate, parseMoney, parseOfx, rowsFromCsv } from './statement';

describe('statement parsing', () => {
  it('reads money in the shapes banks export', () => {
    expect(parseMoney('$1,234.50')).toBe(1234.5);
    expect(parseMoney('(42.00)')).toBe(-42);
    expect(parseMoney('-9.99')).toBe(-9.99);
    expect(parseMoney('12.00-')).toBe(-12);
    expect(parseMoney('')).toBeNull();
  });

  it('reads US, ISO and OFX dates', () => {
    expect(parseDate('12/1/2026')).toBe('2026-12-01');
    expect(parseDate('2026-12-01T10:00:00Z')).toBe('2026-12-01');
    expect(parseDate('20261201120000[-5:EST]')).toBe('2026-12-01');
    expect(parseDate('12/01/26')).toBe('2026-12-01');
  });

  it('handles a signed amount column and quoted commas', () => {
    const t = parseCsv('Date,Description,Amount\n12/01/2026,"AWS, Inc.",-42.50\n12/02/2026,Customer payment,"1,000.00"\n');
    const map = guessColumns(t[0]);
    const { rows, problems } = rowsFromCsv(t, map, false);
    expect(problems).toBe(0);
    expect(rows).toEqual([
      { date: '2026-12-01', amount: -42.5, description: 'AWS, Inc.', reference: undefined },
      { date: '2026-12-02', amount: 1000, description: 'Customer payment', reference: undefined },
    ]);
  });

  it('handles separate debit and credit columns', () => {
    const t = parseCsv('Posting Date,Description,Debit,Credit\r\n2026-12-03,Rent,1500.00,\r\n2026-12-04,Deposit,,250.00\r\n');
    const { rows } = rowsFromCsv(t, guessColumns(t[0]), false);
    expect(rows.map((r) => r.amount)).toEqual([-1500, 250]);
  });

  it('can flip the sign for card exports that show charges as positive', () => {
    const t = parseCsv('Date,Merchant,Amount\n2026-12-05,Figma,15.00\n');
    const { rows } = rowsFromCsv(t, guessColumns(t[0]), true);
    expect(rows[0]).toMatchObject({ description: 'Figma', amount: -15 });
  });

  it('reads OFX with bank ids', () => {
    const ofx = '<OFX><BANKTRANLIST><STMTTRN><TRNTYPE>DEBIT<DTPOSTED>20261206<TRNAMT>-20.00<FITID>abc1<NAME>GITHUB<MEMO>Team plan</STMTTRN></BANKTRANLIST></OFX>';
    expect(parseOfx(ofx)).toEqual([{ date: '2026-12-06', amount: -20, description: 'GITHUB - Team plan', reference: undefined, externalId: 'ofx:abc1' }]);
  });
});
