import { RecordWriter } from './fixed-width';
import type { PostalAddress } from './iris-csv';
import { checkEin, digitsOf } from './tax-id';

export interface Nc3 {
  year: number;
  account: string;
  ein: string;
  name: string;
  address: PostalAddress;
  finalPayDate?: string;
  months: number[];
  reportedPayments: number;
  withheldOnW2s: number;
  withheldOn1099s: number;
}

export function nc3Record(f: Nc3): string {
  if (!/^\d{9}$/.test(f.account)) throw new Error('The NC withholding account number has 9 digits.');
  const ein = checkEin(f.ein);
  if (ein) throw new Error(ein);
  if (f.months.length !== 12) throw new Error('An NC-3 needs 12 months.');
  const withheld = f.withheldOnW2s + f.withheldOn1099s;
  const byMonth = f.months.reduce((a, b) => a + b, 0);
  if (byMonth !== withheld) throw new Error('The months do not add up to the North Carolina tax on the W-2s and 1099s.');
  const difference = f.reportedPayments - withheld;
  if (difference !== 0) throw new Error('North Carolina tax paid and tax withheld differ. Fix that with the Department of Revenue before filing.');

  const r = new RecordWriter(512, 'NC3')
    .number(4, 4, f.year, 'Year')
    .exact(8, 9, f.account)
    .exact(17, 9, digitsOf(f.ein))
    .exact(26, 1, 'F')
    .exact(27, 8, f.finalPayDate ? `${f.finalPayDate.slice(5, 7)}${f.finalPayDate.slice(8, 10)}${f.finalPayDate.slice(0, 4)}` : '')
    .text(35, 70, f.name)
    .text(105, 40, [f.address.line1, f.address.line2].filter(Boolean).join(' '))
    .text(145, 40, f.address.city)
    .text(185, 2, f.address.state)
    .digits(191, 9, digitsOf(f.address.zip), 'ZIP code');
  f.months.forEach((cents, i) => r.number(200 + i * 11, 11, cents, 'Month'));
  for (const [at, cents] of [
    [332, f.reportedPayments],
    [343, f.withheldOnW2s],
    [354, f.withheldOn1099s],
    [365, f.reportedPayments],
    [376, withheld],
    [387, 0],
    [398, 0],
    [409, 0],
    [444, 0],
    [455, 0],
  ]) r.number(at, 11, cents, 'Amount');
  for (const at of [420, 428, 436]) r.number(at, 8, 0, 'Penalty');
  return r.number(466, 9, 0, 'Bank').number(475, 17, 0, 'Bank').number(492, 1, 0, 'Bank').number(493, 10, 0, 'Payment').toString();
}
