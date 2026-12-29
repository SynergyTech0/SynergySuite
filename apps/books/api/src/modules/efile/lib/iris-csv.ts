import { parseCsv, writeCsv } from './csv';
import { dollars } from './figure';
import type { BoxCode } from './form-1099';
import { checkTin, digitsOf, type TinType } from './tax-id';

export interface PostalAddress {
  line1: string;
  line2?: string;
  city: string;
  state: string;
  zip: string;
}

export interface FilingParty {
  tin: string;
  tinType: TinType;
  businessName?: string;
  firstName?: string;
  middleName?: string;
  lastName?: string;
  address: PostalAddress;
  phone?: string;
  email?: string;
}

export interface Record1099 {
  accountNumber: string;
  recipient: FilingParty;
  boxes: Partial<Record<BoxCode, number>>;
}

export interface CsvBatch {
  taxYear: number;
  form: '1099-NEC' | '1099-MISC';
  payer: FilingParty;
  records: Record1099[];
  rowsPerFile: number;
}

export class TemplateError extends Error {
  constructor(readonly problems: string[]) {
    super(problems.join(' '));
  }
}

const clean = (value: string | undefined, max: number): string =>
  (value ?? '')
    .normalize('NFKD')
    .replace(/[^\x20-\x7E]/g, '')
    .replace(/[.#]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max);

const zip = (value: string): string => {
  const d = digitsOf(value);
  if (d.length !== 5 && d.length !== 9) throw new TemplateError([`${value} is not a U.S. ZIP code.`]);
  return d;
};

type Cell = (batch: CsvBatch, record: Record1099) => string;

const party = (who: 'payer' | 'recipient'): [RegExp, Cell][] => {
  const of = (b: CsvBatch, r: Record1099): FilingParty => (who === 'payer' ? b.payer : r.recipient);
  const label = who === 'payer' ? '(?:payer|issuer|filer)' : 'recipient';
  const h = (rest: string): RegExp => new RegExp(`^${label} ${rest}$`);
  return [
    [h('(?:tin type|taxpayer id type)'), (b, r) => of(b, r).tinType],
    [h('(?:taxpayer id number|taxpayer identification number|tin)'), (b, r) => digitsOf(of(b, r).tin)],
    [h('name type'), (b, r) => (of(b, r).businessName ? 'B' : 'I')],
    [h('(?:business or entity name|business name|name)(?: line 1)?'), (b, r) => clean(of(b, r).businessName, 75)],
    [h('(?:business or entity name|business name|name) line 2'), () => ''],
    [h('first name'), (b, r) => (of(b, r).businessName ? '' : clean(of(b, r).firstName, 20))],
    [h('middle name'), (b, r) => (of(b, r).businessName ? '' : clean(of(b, r).middleName, 20))],
    [h('last name(?: surname)?'), (b, r) => (of(b, r).businessName ? '' : clean(of(b, r).lastName, 20))],
    [h('suffix'), () => ''],
    [h('country'), () => 'US'],
    [h('address(?: line)? 1'), (b, r) => clean(of(b, r).address.line1, 35)],
    [h('address(?: line)? 2'), (b, r) => clean(of(b, r).address.line2, 35)],
    [h('city(?: town)?'), (b, r) => clean(of(b, r).address.city, 22)],
    [h('state(?: province territory)?'), (b, r) => clean(of(b, r).address.state, 2).toUpperCase()],
    [h('zip(?: (?:or )?postal)?(?: code)?'), (b, r) => zip(of(b, r).address.zip)],
    [h('phone(?: number)?'), (b, r) => (of(b, r).phone ?? '').replace(/\D/g, '')],
    [h('phone type'), () => ''],
    [h('email(?: address)?'), (b, r) => of(b, r).email ?? ''],
    [h('(?:account number|form account number)'), (_b, r) => r.accountNumber],
  ];
};

const amount = (box: BoxCode): Cell => (_b, r) => (r.boxes[box] ? dollars(r.boxes[box] as number) : '');

const NEC_BOXES: [RegExp, Cell][] = [
  [/^box 1a?\b.*nonemployee compensation$/, amount('NEC-1a')],
  [/^box 4\b.*federal income tax withheld$/, amount('NEC-4')],
];

const MISC_BOXES: [RegExp, Cell][] = [
  [/^box 1\b.*rents$/, amount('MISC-1')],
  [/^box 2\b.*royalties$/, amount('MISC-2')],
  [/^box 3\b.*other income$/, amount('MISC-3')],
  [/^box 4\b.*federal income tax withheld$/, amount('MISC-4')],
  [/^box 6\b.*medical and health care payments$/, amount('MISC-6')],
  [/^box 10\b.*gross proceeds paid to an attorney$/, amount('MISC-10')],
];

const COMMON: [RegExp, Cell][] = [
  [/^form type$/, (b) => b.form],
  [/^tax year$/, (b) => String(b.taxYear)],
  [/^(?:form )?account number$/, (_b, r) => r.accountNumber],
  [/^2nd tin (?:notice|not)$/, () => ''],
  ...party('payer'),
  ...party('recipient'),
];

const normalize = (header: string): string =>
  header
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();

export function fillIrisTemplate(template: string, batch: CsvBatch): string[] {
  const [header] = parseCsv(template);
  if (!header) throw new TemplateError(['The template is empty.']);
  if (!batch.records.length) throw new TemplateError(['There are no forms to put in the file.']);

  const cells = [...COMMON, ...(batch.form === '1099-NEC' ? NEC_BOXES : MISC_BOXES)];
  const problems: string[] = [];
  const used = new Map<Cell, string>();
  const columns = header.map((title) => {
    const found = cells.filter(([pattern]) => pattern.test(normalize(title)));
    if (!found.length) {
      if (title.includes('*')) problems.push(`Books does not know the required column "${title.trim()}".`);
      return () => '';
    }
    const cell = found[0][1];
    const earlier = used.get(cell);
    if (earlier && normalize(earlier) !== normalize(title)) problems.push(`"${earlier}" and "${title}" look like the same column.`);
    used.set(cell, title);
    return cell;
  });

  const needed = new Set(batch.records.flatMap((r) => Object.entries(r.boxes).filter(([, c]) => c).map(([b]) => b as BoxCode)));
  const boxPatterns = batch.form === '1099-NEC' ? NEC_BOXES : MISC_BOXES;
  for (const box of needed) {
    if (!box.startsWith(batch.form.slice(5))) problems.push(`${box} does not belong on a ${batch.form}.`);
  }
  for (const [pattern, cell] of boxPatterns) {
    const carries = batch.records.some((r) => cell(batch, r) !== '');
    if (carries && !header.some((t) => pattern.test(normalize(t)))) problems.push(`The template has no column for ${pattern.source.replace(/\W+/g, ' ').trim()}.`);
  }
  for (const [name, who] of [['payer', batch.payer] as const, ...batch.records.map((r) => [r.accountNumber, r.recipient] as const)]) {
    const bad = checkTin(who.tin, who.tinType);
    if (bad) problems.push(`${name}: ${bad}`);
    if (!who.businessName && !(who.firstName && who.lastName)) problems.push(`${name}: a name is missing.`);
  }
  if (!used.size) problems.push('This does not look like an IRS 1099 template.');
  if (problems.length) throw new TemplateError(problems);

  const files: string[] = [];
  for (let i = 0; i < batch.records.length; i += batch.rowsPerFile) {
    const rows = batch.records.slice(i, i + batch.rowsPerFile).map((r) => columns.map((cell) => cell(batch, r)));
    files.push(`\uFEFF${writeCsv([header, ...rows])}`);
  }
  return files;
}
