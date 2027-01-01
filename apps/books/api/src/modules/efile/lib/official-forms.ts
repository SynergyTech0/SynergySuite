import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { grayscale, PDFDict, PDFDocument, PDFName, StandardFonts, type PDFFont, type PDFTextField } from 'pdf-lib';
import type { Figure } from './figure';
import type { Form940 } from './form-940';
import type { Form941 } from './form-941';
import type { Form944 } from './form-944';
import type { PostalAddress } from './iris-csv';
import { rulesFor } from './rules';
import { digitsOf } from './tax-id';

export const OFFICIAL_FORMS = ['944', '940', '941'] as const;

export type OfficialFormName = (typeof OFFICIAL_FORMS)[number];

export interface OfficialFiler {
  name: string;
  tradeName?: string;
  ein: string;
  address: PostalAddress;
  contactName: string;
  contactPhone: string;
}

export interface OfficialFormInput {
  year: number;
  quarter: number;
  filer: OfficialFiler;
  figures: Form944 | Form940 | Form941;
  draft: boolean;
}

export const DRAFT_LINE = 'DRAFT - not ready to file';

const BLANKS = join(__dirname, '..', '..', '..', '..', 'assets', 'forms');
const ROOT = 'topmostSubform[0].';
const LARGEST = 12;
const SMALLEST = 4;

class Sheet {
  readonly values = new Map<string, string>();
  readonly ticks: string[] = [];

  put(field: string, value: string | undefined): void {
    const text = (value ?? '').replace(/\s+/g, ' ').trim();
    if (text) this.values.set(ROOT + field, text);
  }

  tick(field: string, when = true): void {
    if (when) this.ticks.push(ROOT + field);
  }

  money(dollarsBox: string, cents: number | null, zero: 'write zero' | 'leave zero blank' = 'leave zero blank'): void {
    if (cents === null || (cents === 0 && zero === 'leave zero blank')) return;
    const abs = Math.abs(cents);
    const centsBox = dollarsBox.replace(/_(\d+)\[0\]$/, (_, n: string) => `_${Number(n) + 1}[0]`);
    this.put(dollarsBox, `${cents < 0 ? '-' : ''}${Math.floor(abs / 100).toLocaleString('en-US')}`);
    this.put(centsBox, String(abs % 100).padStart(2, '0'));
  }
}

const einParts = (ein: string): [string, string] | ['', ''] => {
  const d = digitsOf(ein);
  return /^\d{9}$/.test(d) ? [d.slice(0, 2), d.slice(2)] : ['', ''];
};

const street = (a: PostalAddress): string => [a.line1, a.line2].filter(Boolean).join(', ');

const zipCode = (zip: string): string => digitsOf(zip).replace(/^(\d{5})(\d{4})$/, '$1-$2');

const cityLine = (a: PostalAddress): string => [a.city, [a.state, zipCode(a.zip)].filter(Boolean).join(' ')].filter(Boolean).join(', ');

const phone = (value: string): string => {
  const d = value.replace(/\D/g, '').replace(/^1(?=\d{10}$)/, '');
  return d.length === 10 ? `${d.slice(0, 3)}-${d.slice(3, 6)}-${d.slice(6)}` : value;
};

const addUp = (amounts: number[]): number => amounts.reduce((t, c) => t + c, 0);

function entity(sheet: Sheet, at: string, filer: OfficialFiler, einAt = at): void {
  const [prefix, rest] = einParts(filer.ein);
  sheet.put(`${einAt}1[0]`, prefix);
  sheet.put(`${einAt}2[0]`, rest);
  sheet.put(`${at}3[0]`, filer.name);
  sheet.put(`${at}4[0]`, filer.tradeName);
  sheet.put(`${at}5[0]`, street(filer.address));
  sheet.put(`${at}6[0]`, filer.address.city);
  sheet.put(`${at}7[0]`, filer.address.state);
  sheet.put(`${at}8[0]`, zipCode(filer.address.zip));
}

function repeat(sheet: Sheet, boxes: { ein: [string, string]; name: string; street?: string; city?: string }, filer: OfficialFiler): void {
  const [prefix, rest] = einParts(filer.ein);
  sheet.put(boxes.ein[0], prefix);
  sheet.put(boxes.ein[1], rest);
  sheet.put(boxes.name, filer.name);
  if (boxes.street) sheet.put(boxes.street, street(filer.address));
  if (boxes.city) sheet.put(boxes.city, cityLine(filer.address));
}

const noPayrollTaxWages = (social: Figure, medicare: Figure): boolean => social.cents === 0 && medicare.cents === 0;

function fill944(sheet: Sheet, f: Form944, filer: OfficialFiler): void {
  const box = (n: number): string => `Page1[0].f1_${n}[0]`;
  const { lines } = f;
  entity(sheet, 'Page1[0].EntityArea[0].f1_', filer, 'Page1[0].EntityArea[0].EIN_F944[0].f1_');
  sheet.money(box(12), lines['1'].cents);
  sheet.money(box(14), lines['2'].cents);
  sheet.tick('Page1[0].c1_1[0]', noPayrollTaxWages(lines['4a'], lines['4c']));
  sheet.money(box(16), lines['4a'].cents);
  sheet.money(box(18), lines['4a-tax'].cents);
  sheet.money(box(24), lines['4c'].cents);
  sheet.money(box(26), lines['4c-tax'].cents);
  sheet.money(box(28), lines['4d'].cents);
  sheet.money(box(30), lines['4d-tax'].cents);
  sheet.money(box(32), lines['4e'].cents);
  sheet.money(box(34), lines['5'].cents);
  sheet.money(box(36), lines['6'].cents);
  sheet.money(box(38), lines['7'].cents);
  sheet.money(box(42), lines['9'].cents, 'write zero');
  sheet.money(box(44), lines['10'].cents);
  sheet.money(box(46), lines['11'].cents);
  sheet.money(box(48), lines['12a'].cents);

  repeat(sheet, { ein: ['Page2[0].EIN_Number[0].f1_1[0]', 'Page2[0].EIN_Number[0].f1_2[0]'], name: 'Page2[0].Name_ReadOrder[0].f1_3[0]' }, filer);
  const total = lines['9'].cents;
  if (total !== null) {
    const monthly = total >= rulesFor(f.year).depositNotRequiredUnder;
    sheet.tick(`Page2[0].c2_1[${monthly ? 1 : 0}]`);
    if (monthly && f.schedule !== 'semiweekly') {
      f.months.forEach((cents, i) => {
        const quarter = ['First', 'Second', 'Third', 'Fourth'][Math.floor(i / 3)];
        sheet.money(`Page2[0].${quarter}Quarter[0].f2_${i * 2 + 1}[0]`, cents);
      });
      sheet.money('Page2[0].f2_25[0]', addUp(f.months));
    }
  }
  sheet.put('Page2[0].f2_33[0]', phone(filer.contactPhone));

  repeat(sheet, { ein: ['Page3[0].EIN_Number[0].f1_1[0]', 'Page3[0].EIN_Number[0].f1_2[0]'], name: 'Page3[0].f1_3[0]', street: 'Page3[0].f3_3[0]', city: 'Page3[0].f3_4[0]' }, filer);
  sheet.money('Page3[0].f3_1[0]', lines['11'].cents);
}

function fill940(sheet: Sheet, f: Form940, filer: OfficialFiler): void {
  const box = (n: number): string => `Page1[0].f1_${n}[0]`;
  const { lines } = f;
  entity(sheet, 'Page1[0].EntityArea[0].f1_', filer);
  const allExcluded = (lines['9'].cents ?? 0) > 0;
  if (!allExcluded && f.states.length === 1) {
    sheet.put(box(12), f.states[0][0]);
    sheet.put(box(13), f.states[0][1]);
  }
  sheet.tick('Page1[0].c1_6[0]', !allExcluded && f.states.length > 1);
  sheet.tick('Page1[0].c1_7[0]', f.creditReductionStates.length > 0);
  sheet.money(box(14), lines['3'].cents, 'write zero');
  sheet.money(box(16), lines['4'].cents);
  sheet.money(box(18), lines['5'].cents);
  sheet.money(box(20), lines['6'].cents);
  sheet.money(box(22), lines['7'].cents, 'write zero');
  sheet.money(box(24), lines['8'].cents, 'write zero');
  sheet.money(box(26), lines['9'].cents);
  sheet.money(box(28), lines['10'].cents);
  sheet.money(box(30), lines['11'].cents);
  sheet.money(box(32), lines['12'].cents, 'write zero');
  sheet.money(box(34), lines['13'].cents);
  sheet.money(box(36), lines['14'].cents);
  sheet.money(box(38), lines['15a'].cents);

  repeat(sheet, { ein: ['Page2[0].f2_2[0]', 'Page2[0].f2_3[0]'], name: 'Page2[0].f2_1[0]' }, filer);
  if (f.quarters && (lines['12'].cents ?? 0) > rulesFor(f.year).futaQuarterlyDetailOver) {
    f.quarters.forEach((cents, i) => sheet.money(`Page2[0].f2_${4 + i * 2}[0]`, cents));
    sheet.money('Page2[0].f2_12[0]', addUp(f.quarters));
  }
  sheet.put('Page2[0].f2_19[0]', phone(filer.contactPhone));

  repeat(sheet, { ein: ['Page3[0].Line1ReadOrder[0].f3_1[0]', 'Page3[0].Line1ReadOrder[0].f3_2[0]'], name: 'Page3[0].f3_5[0]', street: 'Page3[0].f3_6[0]', city: 'Page3[0].f3_7[0]' }, filer);
  sheet.money('Page3[0].f3_3[0]', lines['14'].cents);
}

function fill941(sheet: Sheet, f: Form941, filer: OfficialFiler): void {
  const box = (n: number): string => `Page1[0].f1_${n}[0]`;
  const { lines } = f;
  entity(sheet, 'Page1[0].Header[0].EntityArea[0].f1_', filer);
  sheet.tick(`Page1[0].Header[0].ReportForQuarter[0].c1_1[${f.quarter - 1}]`);
  sheet.put(box(12), lines['1'].cents === null ? '' : String(lines['1'].cents));
  sheet.money(box(13), lines['2'].cents, 'write zero');
  sheet.money(box(15), lines['3'].cents);
  sheet.tick('Page1[0].c1_3[0]', noPayrollTaxWages(lines['5a'], lines['5c']));
  sheet.money(box(17), lines['5a'].cents);
  sheet.money(box(19), lines['5a-tax'].cents);
  sheet.money(box(25), lines['5c'].cents);
  sheet.money(box(27), lines['5c-tax'].cents);
  sheet.money(box(29), lines['5d'].cents);
  sheet.money(box(31), lines['5d-tax'].cents);
  sheet.money(box(33), lines['5e'].cents);
  sheet.money(box(37), lines['6'].cents);
  sheet.money(box(39), lines['7'].cents);
  sheet.money(box(45), lines['10'].cents);
  sheet.money(box(49), lines['12'].cents, 'write zero');
  sheet.money(box(51), lines['13'].cents);
  sheet.money(box(53), lines['14'].cents);
  sheet.money(box(55), lines['15a'].cents);

  repeat(sheet, { ein: ['Page2[0].EIN_Number[0].f1_1[0]', 'Page2[0].EIN_Number[0].f1_2[0]'], name: 'Page2[0].Name_ReadOrder[0].f1_3[0]' }, filer);
  if (f.schedule !== 'unknown') sheet.tick(`Page2[0].c2_1[${{ none: 0, monthly: 1, semiweekly: 2 }[f.schedule]}]`);
  if (f.schedule === 'monthly') {
    f.months.forEach((cents, i) => sheet.money(`Page2[0].f2_${i * 2 + 1}[0]`, cents));
    sheet.money('Page2[0].f2_7[0]', addUp(f.months));
  }
  sheet.put('Page2[0].f2_15[0]', phone(filer.contactPhone));

  repeat(sheet, { ein: ['Page3[0].EIN_Number[0].f1_1[0]', 'Page3[0].EIN_Number[0].f1_2[0]'], name: 'Page3[0].f1_3[0]', street: 'Page3[0].f4_5[0]', city: 'Page3[0].f4_6[0]' }, filer);
  sheet.tick(`Page3[0].Line3_ReadOrder[0].c4_1[${f.quarter - 1}]`);
  sheet.money('Page3[0].f4_2[0]', lines['14'].cents);
}

const printable = (text: string, font: PDFFont): string => {
  const known = new Set(font.getCharacterSet());
  return [...text.normalize('NFC')].map((c) => (known.has(c.codePointAt(0) as number) ? c : c.normalize('NFKD').replace(/[^\x20-\x7E]/g, '') || '?')).join('');
};

function write(field: PDFTextField, value: string, font: PDFFont): void {
  const text = printable(value, font);
  const { width, height } = field.acroField.getWidgets()[0].getRectangle();
  const fits = Math.floor(Math.min((width - 4) / font.widthOfTextAtSize(text, 1), height - 3) * 2) / 2;
  field.setText(text);
  field.setFontSize(field.isCombed() ? LARGEST : Math.max(SMALLEST, Math.min(LARGEST, fits)));
  field.updateAppearances(font);
}

function keepPlainForm(doc: PDFDocument, font: PDFFont): void {
  const acroForm = doc.catalog.getOrCreateAcroForm().dict;
  acroForm.delete(PDFName.of('XFA'));
  acroForm.delete(PDFName.of('SigFlags'));
  for (const key of ['Perms', 'Names']) doc.catalog.delete(PDFName.of(key));
  const fonts = acroForm.lookup(PDFName.of('DR'), PDFDict).lookup(PDFName.of('Font'), PDFDict);
  fonts.set(PDFName.of(font.name), font.ref);
}

const SCHEDULE_A = 'AK AL AR AZ CA CO CT DC DE FL GA HI IA ID IL IN KS KY LA MA MD ME MI MN MO MS MT NC ND NE NH NJ NM NV NY OH OK OR PA RI SC SD TN TX UT VA VT WA WI WV WY PR VI'.split(' ');

const needsScheduleA = (f: Form940): boolean => (f.lines['9'].cents ?? 0) === 0 && (f.states.length > 1 || f.creditReductionStates.length > 0);

function tick(doc: PDFDocument, name: string, what: string): void {
  const { acroField } = doc.getForm().getCheckBox(name);
  const on = acroField.getOnValue();
  if (!on) throw new Error(`The ${what} has changed.`);
  acroField.setValue(on);
}

async function scheduleA(f: Form940, filer: OfficialFiler): Promise<PDFDocument> {
  const doc = await PDFDocument.load(await readFile(join(BLANKS, String(f.year), 'f940sa.pdf')), { updateMetadata: false });
  const font = await doc.embedFont(StandardFonts.Courier);
  const page = doc.getPage(0);
  doc.catalog.getOrCreateAcroForm().dict.delete(PDFName.of('XFA'));
  const boxes = new Map(doc.getForm().getFields().map((x) => [x.getName().split('.').pop() as string, x.acroField.getWidgets()[0].getRectangle()]));
  const type = (box: string, value: string, centered: boolean): void => {
    const at = boxes.get(box);
    if (!at) throw new Error(`The ${f.year} Schedule A (Form 940) has changed.`);
    const text = printable(value, font);
    const size = Math.max(SMALLEST, Math.min(LARGEST, (at.width - 2) / font.widthOfTextAtSize(text, 1)));
    page.drawText(text, { x: at.x + (centered ? (at.width - font.widthOfTextAtSize(text, size)) / 2 : 2), y: at.y + (at.height - size * 0.6) / 2, size, font });
  };
  const ein = digitsOf(filer.ein);
  if (/^\d{9}$/.test(ein)) [...ein].forEach((digit, i) => type(`f1_${i + 1}[0]`, digit, true));
  if (filer.name) type('f1_10[0]', filer.name, false);
  for (const state of f.states) {
    const row = SCHEDULE_A.indexOf(state);
    if (row < 0) throw new Error(`${state} is not on Schedule A (Form 940).`);
    type(`c1_${row + 1}[0]`, 'X', true);
  }
  page.node.delete(PDFName.of('Annots'));
  return doc;
}

export async function fillOfficialForm(form: OfficialFormName, input: OfficialFormInput): Promise<Uint8Array> {
  const { year, quarter, filer, figures, draft } = input;
  if (figures.year !== year || ('quarter' in figures && figures.quarter !== quarter)) throw new Error('The figures are for another period.');
  const blank = await readFile(join(BLANKS, String(year), `f${form}.pdf`)).catch(() => {
    throw new Error(`Books does not have the ${year} Form ${form}.`);
  });
  const sheet = new Sheet();
  if (form === '944') fill944(sheet, figures as Form944, filer);
  else if (form === '940') fill940(sheet, figures as Form940, filer);
  else fill941(sheet, figures as Form941, filer);

  const doc = await PDFDocument.load(blank, { updateMetadata: false });
  const font = await doc.embedFont(StandardFonts.Courier);
  keepPlainForm(doc, font);
  const fields = doc.getForm();
  for (const [name, value] of sheet.values) write(fields.getTextField(name), value, font);
  for (const name of sheet.ticks) tick(doc, name, `${year} Form ${form}`);
  if (form === '940' && needsScheduleA(figures as Form940)) {
    const [page] = await doc.copyPages(await scheduleA(figures as Form940, filer), [0]);
    doc.addPage(page);
  }
  if (draft) {
    const bold = await doc.embedFont(StandardFonts.HelveticaBold);
    for (const page of doc.getPages()) {
      const { width, height } = page.getSize();
      page.drawText(DRAFT_LINE, { x: (width - bold.widthOfTextAtSize(DRAFT_LINE, 11)) / 2, y: height - 24, size: 11, font: bold, color: grayscale(0.45) });
    }
  }
  return doc.save({ updateFieldAppearances: false });
}
