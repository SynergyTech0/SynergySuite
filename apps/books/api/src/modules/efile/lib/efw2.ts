import type { PostalAddress } from './iris-csv';
import { RecordWriter } from './fixed-width';
import { checkEin, checkSsn, digitsOf } from './tax-id';
import type { W2 } from './w2';

export interface Efw2Contact {
  name: string;
  phone: string;
  email: string;
}

export interface Efw2Employer {
  ein: string;
  name: string;
  address: PostalAddress;
  contact: Efw2Contact;
  closedThisYear: boolean;
  bsoUserId: string;
  ncWithholdingAccount?: string;
}

export interface Efw2Employee {
  ssn: string;
  firstName: string;
  middleName?: string;
  lastName: string;
  address: PostalAddress;
  retirementPlan: boolean;
  w2: W2;
}

const STATE_CODES: Record<string, string> = { NC: '37' };

const LENGTH = 512;

function amount(w2: W2, box: keyof W2['boxes']): number {
  const { cents, missing } = w2.boxes[box];
  if (cents === null) throw new Error(missing.join(' '));
  if (cents < 0) throw new Error('A W-2 amount cannot be negative.');
  return cents;
}

function place(r: RecordWriter, at: { location: number; delivery: number; city: number; state: number; zip: number }, a: PostalAddress): void {
  const zip = digitsOf(a.zip);
  if (zip.length !== 5 && zip.length !== 9) throw new Error('A ZIP code needs 5 or 9 digits.');
  r.text(at.location, 22, a.line2)
    .text(at.delivery, 22, a.line1)
    .text(at.city, 22, a.city)
    .text(at.state, 2, a.state)
    .digits(at.zip, 5, zip.slice(0, 5), 'ZIP code')
    .digits(at.zip + 5, 4, zip.slice(5), 'ZIP extension');
}

function submitter(e: Efw2Employer): RecordWriter {
  const r = new RecordWriter(LENGTH, 'RA');
  if (!/^[A-Za-z0-9]{8}$/.test(e.bsoUserId)) throw new Error('The Social Security user ID has 8 characters.');
  r.digits(3, 9, digitsOf(e.ein), 'EIN').text(12, 8, e.bsoUserId).exact(29, 1, '0').exact(36, 2, '98').text(38, 57, e.name);
  place(r, { location: 95, delivery: 117, city: 139, state: 161, zip: 163 }, e.address);
  r.text(217, 57, e.name);
  place(r, { location: 274, delivery: 296, city: 318, state: 340, zip: 342 }, e.address);
  return r
    .text(396, 27, e.contact.name)
    .digits(423, 15, e.contact.phone.replace(/\D/g, ''), 'Contact phone')
    .exact(446, 40, e.contact.email)
    .exact(500, 1, 'L');
}

function employer(e: Efw2Employer, year: number): RecordWriter {
  const r = new RecordWriter(LENGTH, 'RE');
  r.number(3, 4, year, 'Tax year')
    .digits(8, 9, digitsOf(e.ein), 'EIN')
    .exact(26, 1, e.closedThisYear ? '1' : '0')
    .text(40, 57, e.name);
  place(r, { location: 97, delivery: 119, city: 141, state: 163, zip: 165 }, e.address);
  return r
    .exact(174, 1, 'N')
    .exact(219, 1, 'R')
    .exact(221, 1, '0')
    .text(222, 27, e.contact.name)
    .digits(249, 15, e.contact.phone.replace(/\D/g, ''), 'Contact phone')
    .exact(279, 40, e.contact.email);
}

const MONEY_FIELDS: [keyof W2['boxes'], number, number][] = [
  ['wages', 188, 10],
  ['federalTax', 199, 25],
  ['socialSecurityWages', 210, 40],
  ['socialSecurityTax', 221, 55],
  ['medicareWages', 232, 70],
  ['medicareTax', 243, 85],
  ['retirement401k', 287, 145],
];

function employee(p: Efw2Employee): RecordWriter {
  const r = new RecordWriter(LENGTH, 'RW');
  r.digits(3, 9, digitsOf(p.ssn), 'Social Security number').text(12, 15, p.firstName).text(27, 15, p.middleName).text(42, 20, p.lastName);
  place(r, { location: 66, delivery: 88, city: 110, state: 132, zip: 134 }, p.address);
  for (let at = 188; at <= 474; at += 11) if (![265, 342, 397].includes(at)) r.number(at, 11, 0, 'Amount');
  for (const [box, at] of MONEY_FIELDS) r.number(at, 11, amount(p.w2, box), box);
  return r
    .exact(486, 1, '0')
    .exact(488, 1, p.retirementPlan ? '1' : '0')
    .exact(489, 1, '0');
}

function stateRecord(p: Efw2Employee, state: W2['states'][number], e: Efw2Employer): RecordWriter {
  const code = STATE_CODES[state.state];
  if (!code) throw new Error(`Books cannot write state records for ${state.state} yet.`);
  if (state.wages.cents === null || state.tax.cents === null) throw new Error([...state.wages.missing, ...state.tax.missing].join(' '));
  if (state.tax.cents > 0 && !/^\d{9}$/.test(e.ncWithholdingAccount ?? '')) {
    throw new Error('North Carolina tax was withheld, so the 9-digit NC withholding account number is needed.');
  }
  const r = new RecordWriter(LENGTH, 'RS');
  r.exact(3, 2, code)
    .digits(10, 9, digitsOf(p.ssn), 'Social Security number')
    .text(19, 15, p.firstName)
    .text(34, 15, p.middleName)
    .text(49, 20, p.lastName);
  place(r, { location: 73, delivery: 95, city: 117, state: 139, zip: 141 }, p.address);
  return r
    .digits(248, 20, e.ncWithholdingAccount ?? '', 'NC withholding account')
    .exact(274, 2, code)
    .number(276, 11, state.wages.cents, 'State wages')
    .number(287, 11, state.tax.cents, 'State tax');
}

function totals(people: Efw2Employee[]): RecordWriter {
  const r = new RecordWriter(LENGTH, 'RT').number(3, 7, people.length, 'Employees');
  for (let at = 10; at <= 400; at += 15) if (![115, 220].includes(at)) r.number(at, 15, 0, 'Total');
  for (const [box, , at] of MONEY_FIELDS) {
    r.number(at, 15, people.reduce((total, p) => total + amount(p.w2, box), 0), box);
  }
  return r;
}

export function checkEfw2(e: Efw2Employer, people: Efw2Employee[]): string[] {
  const problems: string[] = [];
  const ein = checkEin(e.ein);
  if (ein) problems.push(`Employer: ${ein}`);
  if (!people.length) problems.push('There are no W-2s for the year.');
  if (!e.contact.name || !e.contact.phone.replace(/\D/g, '') || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e.contact.email) || e.contact.email.length > 40) {
    problems.push('Employer: a contact name, phone and email are needed.');
  }
  const seen = new Set<string>();
  for (const p of people) {
    const who = `${p.firstName} ${p.lastName}`.trim() || 'An employee';
    const ssn = checkSsn(p.ssn);
    if (ssn) problems.push(`${who}: ${ssn}`);
    if (seen.has(digitsOf(p.ssn))) problems.push(`${who}: two employees have the same Social Security number.`);
    seen.add(digitsOf(p.ssn));
    if (!p.firstName || !p.lastName) problems.push(`${who}: first and last name are needed.`);
    problems.push(...p.w2.problems.map((x) => `${who}: ${x}`));
    for (const f of [...Object.values(p.w2.boxes), ...p.w2.states.flatMap((s) => [s.wages, s.tax])]) {
      problems.push(...f.missing.map((x) => `${who}: ${x}`));
    }
  }
  return [...new Set(problems)];
}

export function writeEfw2(e: Efw2Employer, people: Efw2Employee[], options: { withStates: boolean }): string {
  const problems = checkEfw2(e, people);
  if (problems.length) throw new Error(problems.join(' '));
  const year = people[0].w2.year;
  const lines = [submitter(e), employer(e, year)];
  for (const p of people) {
    lines.push(employee(p));
    if (options.withStates) lines.push(...p.w2.states.map((s) => stateRecord(p, s, e)));
  }
  lines.push(totals(people), new RecordWriter(LENGTH, 'RF').number(8, 9, people.length, 'Employees'));
  return `${lines.map(String).join('\r\n')}\r\n`;
}
