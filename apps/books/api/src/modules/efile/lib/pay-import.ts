import { parseCsv } from './csv';
import { toCents } from './figure';
import type { PayStatement } from './w2';

export const PAY_COLUMNS = {
  employee: ['employee', 'employee name', 'name'],
  payDate: ['pay date', 'check date', 'paycheck date', 'date'],
  gross: ['gross', 'gross pay', 'total pay', 'gross wages'],
  federalWages: ['federal wages', 'federal taxable wages', 'fit taxable wages', 'federal income tax wages'],
  socialSecurityWages: ['social security wages', 'social security taxable wages', 'ss wages'],
  medicareWages: ['medicare wages', 'medicare taxable wages'],
  federalTax: ['federal income tax', 'federal withholding', 'fit', 'fed income tax'],
  socialSecurityTax: ['social security', 'social security tax', 'social security employee', 'ss employee'],
  medicareTax: ['medicare', 'medicare tax', 'medicare employee'],
  additionalMedicareTax: ['additional medicare', 'additional medicare tax', 'medicare employee addl tax'],
  state: ['state', 'work state'],
  stateWages: ['state wages', 'state taxable wages', 'nc wages'],
  stateTax: ['state income tax', 'state withholding', 'nc income tax', 'nc withholding'],
  state2: ['state 2', 'second state', 'other state'],
  stateWages2: ['state wages 2', 'second state wages', 'other state wages'],
  stateTax2: ['state income tax 2', 'state withholding 2', 'second state income tax', 'other state income tax'],
  federalTaxNotWithheld: ['federal income tax not withheld', 'federal withholding not withheld'],
  socialSecurityTaxNotWithheld: ['social security not withheld', 'social security tax not withheld'],
  medicareTaxNotWithheld: ['medicare not withheld', 'medicare tax not withheld'],
  retirement401k: ['401k', '401 k', '401k employee', '401 k employee'],
  healthCoverageCost: ['health coverage cost', 'employer health coverage'],
} as const;

export type PayColumn = keyof typeof PAY_COLUMNS;

const REQUIRED: PayColumn[] = ['employee', 'payDate', 'gross', 'federalTax', 'socialSecurityTax', 'medicareTax'];
const DEDUCTIONS: PayColumn[] = ['federalTax', 'socialSecurityTax', 'medicareTax', 'additionalMedicareTax', 'stateTax', 'stateTax2', 'federalTaxNotWithheld', 'socialSecurityTaxNotWithheld', 'medicareTaxNotWithheld', 'retirement401k'];
const WAGES: PayColumn[] = ['federalWages', 'socialSecurityWages', 'medicareWages', 'stateWages', 'healthCoverageCost', 'stateWages2'];

export interface ImportedPay extends PayStatement {
  employeeName: string;
}

export interface PayImport {
  statements: ImportedPay[];
  problems: string[];
  unusedColumns: string[];
}

const plain = (s: string): string =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();

export function readDate(text: string): string | null {
  const t = text.trim();
  const iso = /^(\d{4})-(\d{2})-(\d{2})/.exec(t);
  const us = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(t);
  const [y, m, d] = iso ? [iso[1], iso[2], iso[3]] : us ? [us[3], us[1].padStart(2, '0'), us[2].padStart(2, '0')] : [];
  if (!y) return null;
  const date = new Date(`${y}-${m}-${d}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === `${y}-${m}-${d}` ? `${y}-${m}-${d}` : null;
}

function readAmount(text: string): number {
  const t = text.trim().replace(/[$,\s]/g, '');
  return toCents(/^\(.*\)$/.test(t) ? `-${t.slice(1, -1)}` : t);
}

export function readPayFile(text: string, chosen: Partial<Record<PayColumn, string>> = {}): PayImport {
  const rows = parseCsv(text).filter((r) => r.some((c) => c.trim()));
  const names = Object.keys(PAY_COLUMNS) as PayColumn[];
  const matches = (header: string[], column: PayColumn): number =>
    header.findIndex((h) => (chosen[column] ? plain(h) === plain(chosen[column] as string) : (PAY_COLUMNS[column] as readonly string[]).includes(plain(h))));
  const headerAt = rows.findIndex((r) => matches(r, 'employee') >= 0 && matches(r, 'payDate') >= 0);
  if (headerAt < 0) return { statements: [], problems: ['No row names both an employee column and a pay date column.'], unusedColumns: [] };

  const header = rows[headerAt];
  const at = Object.fromEntries(names.map((n) => [n, matches(header, n)])) as Record<PayColumn, number>;
  const problems = REQUIRED.filter((n) => at[n] < 0).map((n) => `The file has no column for ${plain(PAY_COLUMNS[n][0])}.`);
  const used = new Set(Object.values(at));
  const unusedColumns = header.filter((h, i) => h.trim() && !used.has(i));
  if (problems.length) return { statements: [], problems, unusedColumns };

  const flipped = new Set(
    names.filter((n) => {
      if (at[n] < 0 || !DEDUCTIONS.includes(n)) return false;
      const amounts = rows.slice(headerAt + 1).map((r) => (r[at[n]] ?? '').trim());
      return amounts.filter((v) => /^\$?\(|^-/.test(v)).length > amounts.filter((v) => /^\$?[1-9.]|^\$?0\.\d*[1-9]/.test(v)).length;
    }),
  );
  const statements: ImportedPay[] = [];
  const seen = new Map<string, number>();
  rows.slice(headerAt + 1).forEach((row, i) => {
    const line = headerAt + i + 2;
    const cell = (n: PayColumn): string => (at[n] < 0 ? '' : (row[at[n]] ?? '').trim());
    const name = cell('employee');
    if (!name || /^(grand )?total/i.test(name)) return;
    const payDate = readDate(cell('payDate'));
    if (!payDate) {
      problems.push(`Row ${line}: "${cell('payDate')}" is not a pay date.`);
      return;
    }
    try {
      const amount = (n: PayColumn): number => (cell(n) ? readAmount(cell(n)) * (flipped.has(n) ? -1 : 1) + 0 : 0);
      const wage = (n: PayColumn): number | null => (cell(n) ? readAmount(cell(n)) : null);
      const [federalWages, socialSecurityWages, medicareWages, stateWages, healthCoverageCost, stateWages2] = WAGES.map(wage);
      const [state, state2] = [cell('state').toUpperCase(), cell('state2').toUpperCase()];
      if (!state2 && (stateWages2 || amount('stateTax2'))) throw new Error('The second state has pay or tax but no name');
      if (state2 && (!state || state === state2)) throw new Error('The second state needs a different first state');
      const short = { federalTax: amount('federalTaxNotWithheld'), socialSecurityTax: amount('socialSecurityTaxNotWithheld'), medicareTax: amount('medicareTaxNotWithheld') };
      const employeeId = plain(name);
      const count = (seen.get(`${employeeId}|${payDate}`) ?? 0) + 1;
      seen.set(`${employeeId}|${payDate}`, count);
      statements.push({
        id: `${employeeId}|${payDate}|${count}`,
        imported: true,
        employeeId,
        employeeName: name,
        payDate,
        gross: readAmount(cell('gross')),
        federalWages,
        socialSecurityWages,
        medicareWages,
        federalTax: amount('federalTax'),
        socialSecurityTax: amount('socialSecurityTax'),
        medicareTax: amount('medicareTax'),
        additionalMedicareTax: amount('additionalMedicareTax'),
        state: state || null,
        stateWages,
        stateTax: amount('stateTax'),
        ...(state2 ? { otherStates: [{ state: state2, wages: stateWages2, tax: amount('stateTax2') }] } : {}),
        ...(Object.values(short).some(Boolean) ? { notWithheld: short } : {}),
        retirement401k: amount('retirement401k'),
        healthCoverageCost,
      });
    } catch (e) {
      problems.push(`Row ${line}: ${(e as Error).message}.`);
    }
  });
  if (!statements.length && !problems.length) problems.push('The file has no paychecks in it.');
  return { statements, problems, unusedColumns };
}
