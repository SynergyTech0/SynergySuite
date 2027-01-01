import { writeFileSync } from 'node:fs';
import { PDFCheckBox, PDFDocument, PDFName, PDFStream, PDFTextField } from 'pdf-lib';
import type { Source } from './figure';
import { buildForm940 } from './form-940';
import { buildForm941 } from './form-941';
import { buildForm944 } from './form-944';
import { FilingError } from './filing-steps';
import { Filings } from './filings';
import { fillOfficialForm, OFFICIAL_FORMS, type OfficialFormInput, type OfficialFormName } from './official-forms';
import { rulesFor } from './rules';
import type { EfileStore, StoredAnswer } from './store';
import type { PayStatement } from './w2';

const rules = rulesFor(2026);

const filer = {
  name: 'Example Widgets Inc',
  tradeName: 'Example Widgets',
  ein: '001234567',
  address: { line1: '100 Sample Street', line2: 'Suite 5', city: 'Exampleton', state: 'NC', zip: '000010002' },
  contactName: 'Pat Sample',
  contactPhone: '(555) 555-0100',
};

const stub = (employeeId: string, payDate: string, gross: number, over: Partial<PayStatement> = {}): PayStatement => ({
  id: `${employeeId}-${payDate}`,
  imported: false,
  employeeId,
  payDate,
  gross,
  federalWages: gross,
  socialSecurityWages: gross,
  medicareWages: gross,
  federalTax: Math.round(gross * 0.1),
  socialSecurityTax: Math.round(gross * 0.062),
  medicareTax: Math.round(gross * 0.0145),
  additionalMedicareTax: 0,
  state: 'NC',
  stateWages: gross,
  stateTax: 0,
  retirement401k: 0,
  healthCoverageCost: null,
  ...over,
});

const deposit = (cents: number): Source[] => [{ kind: 'deposit', id: 'made-up', cents }];

const people = Array.from({ length: 14 }, (_, i) => `worker-${i + 1}`);
const team = people.flatMap((id, i) => [`2026-02-1${i % 5}`, '2026-05-15', '2026-08-14', '2026-11-13'].map((date) => stub(id, date, 312_345 + i * 101, { state: i % 2 ? 'NC' : 'SC' })));

interface Read {
  text: (name: string) => string;
  money: (name: string) => number | null;
  ticked: string[];
  filled: string[];
  doc: PDFDocument;
}

const next = (name: string): string => name.replace(/_(\d+)$/, (_, n: string) => `_${Number(n) + 1}`);
const short = (name: string): string => name.replace('topmostSubform[0].', '').replace(/\[0\]/g, '');

async function fill(form: OfficialFormName, figures: OfficialFormInput['figures'], over: Partial<OfficialFormInput> = {}): Promise<Read> {
  const quarter = 'quarter' in figures ? figures.quarter : 0;
  const doc = await PDFDocument.load(await fillOfficialForm(form, { year: 2026, quarter, filer, figures, draft: false, ...over }));
  const fields = doc.getForm().getFields();
  const texts = new Map(fields.filter((f): f is PDFTextField => f instanceof PDFTextField).map((f) => [short(f.getName()), f.getText() ?? '']));
  const text = (name: string): string => {
    const value = texts.get(name);
    if (value === undefined) throw new Error(`No box ${name}`);
    return value;
  };
  return {
    doc,
    text,
    money: (name) => {
      const [whole, cents] = [text(name), text(next(name))];
      if (!whole && !cents) return null;
      expect(whole).toMatch(/^-?\d{1,3}(,\d{3})*$/);
      expect(cents).toMatch(/^\d\d$/);
      const size = Number(whole.replace(/[-,]/g, '')) * 100 + Number(cents);
      return whole.startsWith('-') ? -size : size;
    },
    ticked: fields.filter((f): f is PDFCheckBox => f instanceof PDFCheckBox && f.isChecked()).map((f) => short(f.getName())),
    filled: [...texts].filter(([, value]) => value).map(([name]) => name),
  };
}

const n = (value: number | null): number => value ?? 0;

const SIGNING: Record<OfficialFormName, { texts: [number, number]; phone: string; ticks: string[] }> = {
  '944': { texts: [28, 42], phone: 'Page2.f2_33', ticks: ['Page2.c2_3', 'Page2.c2_3[1]', 'Page2.c2_4'] },
  '940': { texts: [14, 28], phone: 'Page2.f2_19', ticks: ['Page2.c2_1', 'Page2.c2_1[1]', 'Page2.c2_2'] },
  '941': { texts: [10, 24], phone: 'Page2.f2_15', ticks: ['Page2.c2_4', 'Page2.c2_4[1]', 'Page2.c2_5'] },
};

const nothingSigned = (form: OfficialFormName, read: Read): void => {
  const { texts, phone, ticks } = SIGNING[form];
  const names = Array.from({ length: texts[1] - texts[0] + 1 }, (_, i) => `Page2.f2_${texts[0] + i}`);
  expect(names.filter((name) => read.text(name))).toEqual([phone]);
  expect(read.text(phone)).toBe('555-555-0100');
  expect(read.ticked.filter((name) => ticks.includes(name))).toEqual([]);
};

const form944 = (statements: PayStatement[], over: Partial<Parameters<typeof buildForm944>[0]> = {}) =>
  buildForm944({ statements, deposits: deposit(1_000_000), lookbackTax: 0, toldToFile: true, ...over }, rules);
const form940 = (statements: PayStatement[], over: Partial<Parameters<typeof buildForm940>[0]> = {}) =>
  buildForm940({ statements, exempt: [], deposits: deposit(0), stateUnemployment: 'paid-in-full-on-time', ...over }, rules);
const form941 = (statements: PayStatement[], quarter: 1 | 2 | 3 | 4, over: Partial<Parameters<typeof buildForm941>[0]> = {}) =>
  buildForm941({ statements, deposits: deposit(100_000), lookbackTax: 0, priorQuarterTax: 900_000, activeOnThe12th: people.length, ...over }, quarter, rules);

describe('Form 944 on the IRS form', () => {
  it('puts every figure in its box and adds up', async () => {
    const figures = form944(team);
    const read = await fill('944', figures);
    const line = (key: keyof typeof figures.lines): number | null => figures.lines[key].cents;
    expect([read.text('Page1.EntityArea.EIN_F944.f1_1'), read.text('Page1.EntityArea.EIN_F944.f1_2')]).toEqual(['00', '1234567']);
    expect([3, 4, 5, 6, 7, 8].map((i) => read.text(`Page1.EntityArea.f1_${i}`))).toEqual(['Example Widgets Inc', 'Example Widgets', '100 Sample Street, Suite 5', 'Exampleton', 'NC', '00001-0002']);
    const boxes = { '1': 12, '2': 14, '4a': 16, '4a-tax': 18, '4c': 24, '4c-tax': 26, '4e': 32, '5': 34, '6': 36, '7': 38, '9': 42, '10': 44, '11': 46 } as const;
    for (const [key, box] of Object.entries(boxes)) expect([key, read.money(`Page1.f1_${box}`)]).toEqual([key, line(key as keyof typeof boxes)]);
    const at = (box: number): number => n(read.money(`Page1.f1_${box}`));
    expect(at(18)).toBe(Math.round(at(16) * 0.124));
    expect(at(26)).toBe(Math.round(at(24) * 0.029));
    expect(at(18) + at(22) + at(26) + at(30)).toBe(at(32));
    expect(at(14) + at(32)).toBe(at(34));
    expect(at(34) + at(36)).toBe(at(38));
    expect(at(38) - at(40)).toBe(at(42));
    expect(at(42) - at(44)).toBe(at(46));
    expect(at(46)).toBeGreaterThan(0);
    expect(read.money('Page1.f1_48')).toBeNull();

    expect(read.ticked).toEqual(['Page2.c2_1[1]']);
    const months = ['First', 'Second', 'Third', 'Fourth'].flatMap((q, i) => [1, 3, 5].map((m) => read.money(`Page2.${q}Quarter.f2_${i * 6 + m}`)));
    expect(months.map(n)).toEqual(figures.months);
    expect(months.filter((m) => m !== null)).toHaveLength(4);
    expect(read.money('Page2.f2_25')).toBe(at(42));
    expect(months.reduce<number>((t, m) => t + n(m), 0)).toBe(at(42));

    expect(read.money('Page3.f3_1')).toBe(at(46));
    expect([read.text('Page3.EIN_Number.f1_1'), read.text('Page3.EIN_Number.f1_2'), read.text('Page3.f1_3'), read.text('Page3.f3_3'), read.text('Page3.f3_4')]).toEqual([
      '00',
      '1234567',
      'Example Widgets Inc',
      '100 Sample Street, Suite 5',
      'Exampleton, NC 00001-0002',
    ]);
    nothingSigned('944', read);
  });

  it('leaves the months blank under $2,500 and shows an overpayment', async () => {
    const figures = form944([stub('worker-1', '2026-06-12', 300_000)], { deposits: deposit(90_000) });
    const read = await fill('944', figures);
    expect(read.ticked).toEqual(['Page2.c2_1']);
    expect(read.filled.filter((name) => /^Page2\..*f2_/.test(name))).toEqual(['Page2.f2_33']);
    expect(read.money('Page1.f1_46')).toBeNull();
    expect(read.money('Page1.f1_48')).toBe(90_000 - n(read.money('Page1.f1_42')));
    expect(read.money('Page3.f3_1')).toBeNull();
  });

  it('leaves the months to Form 945-A for a semiweekly depositor', async () => {
    const read = await fill('944', form944(team, { lookbackTax: 6_000_000 }));
    expect(read.ticked).toEqual(['Page2.c2_1[1]']);
    expect(read.filled.filter((name) => /^Page2\..*f2_/.test(name))).toEqual(['Page2.f2_33']);
  });

  it('writes a minus sign for a fraction of a cent taken off', async () => {
    const figures = form944([stub('worker-1', '2026-06-12', 300_000, { medicareTax: 4_347 })]);
    expect(figures.lines['6'].cents).toBe(-3);
    const read = await fill('944', figures);
    expect([read.text('Page1.f1_36'), read.text('Page1.f1_37')]).toEqual(['-0', '03']);
    expect(n(read.money('Page1.f1_34')) - 3).toBe(read.money('Page1.f1_38'));
  });

  it('leaves a missing figure blank', async () => {
    const figures = form944([...team, stub('worker-1', '2026-12-11', 300_000, { federalWages: null })], { deposits: null });
    const read = await fill('944', figures, { draft: true });
    for (const box of [12, 44, 46, 48]) expect(read.money(`Page1.f1_${box}`)).toBeNull();
    expect(read.money('Page1.f1_16')).toBe(figures.lines['4a'].cents);
    expect(read.money('Page3.f3_1')).toBeNull();
  });

  it('uses the line 3 box when no wages are taxed for Social Security or Medicare', async () => {
    const figures = form944([stub('worker-1', '2026-06-12', 300_000, { socialSecurityWages: 0, medicareWages: 0, socialSecurityTax: 0, medicareTax: 0 })]);
    const read = await fill('944', figures);
    expect(read.ticked).toEqual(['Page1.c1_1', 'Page2.c2_1']);
    expect([16, 18, 20, 22, 24, 26, 28, 30, 32].map((box) => read.money(`Page1.f1_${box}`))).toEqual(Array(9).fill(null));
    expect(read.money('Page1.f1_42')).toBe(30_000);
  });

  it('writes zero only on line 9 when nothing is owed', async () => {
    const figures = form944([stub('worker-1', '2026-06-12', 300_000, { federalTax: 0, socialSecurityWages: 0, medicareWages: 0, socialSecurityTax: 0, medicareTax: 0 })], { deposits: [] });
    const read = await fill('944', figures);
    expect([read.text('Page1.f1_42'), read.text('Page1.f1_43')]).toEqual(['0', '00']);
    for (const box of [14, 34, 36, 38, 44, 46, 48]) expect(read.text(`Page1.f1_${box}`)).toBe('');
  });
});

describe('Form 940 on the IRS form', () => {
  it('puts every figure in its box, ticks several states and lists the quarters over $500', async () => {
    const figures = form940(team);
    const read = await fill('940', figures);
    const boxes = { '3': 14, '5': 18, '6': 20, '7': 22, '8': 24, '12': 32, '14': 36 } as const;
    for (const [key, box] of Object.entries(boxes)) expect([key, read.money(`Page1.f1_${box}`)]).toEqual([key, figures.lines[key as keyof typeof boxes].cents]);
    const at = (box: number): number => n(read.money(`Page1.f1_${box}`));
    expect(at(16) + at(18)).toBe(at(20));
    expect(at(14) - at(20)).toBe(at(22));
    expect(at(22)).toBe(people.length * 700_000);
    expect(Math.round(at(22) * 0.006)).toBe(at(24));
    expect(at(24) + at(26) + at(28) + at(30)).toBe(at(32));
    expect(at(32) - at(34)).toBe(at(36));
    expect([16, 26, 28, 30, 34, 38].map((box) => read.text(`Page1.f1_${box}`))).toEqual(Array(6).fill(''));
    expect(read.ticked).toEqual(['Page1.c1_6']);
    expect([read.text('Page1.f1_12'), read.text('Page1.f1_13')]).toEqual(['', '']);

    const quarters = [4, 6, 8, 10].map((i) => read.money(`Page2.f2_${i}`));
    expect(quarters.map(n)).toEqual(figures.quarters);
    expect(quarters[3]).toBeNull();
    expect(quarters.reduce<number>((t, q) => t + n(q), 0)).toBe(read.money('Page2.f2_12'));
    expect(read.money('Page2.f2_12')).toBe(at(32));
    expect([read.text('Page2.f2_1'), read.text('Page2.f2_2'), read.text('Page2.f2_3')]).toEqual(['Example Widgets Inc', '00', '1234567']);

    expect(read.money('Page3.f3_3')).toBe(at(36));
    expect([5, 6, 7].map((i) => read.text(`Page3.f3_${i}`))).toEqual(['Example Widgets Inc', '100 Sample Street, Suite 5', 'Exampleton, NC 00001-0002']);
    expect([read.text('Page3.Line1ReadOrder.f3_1'), read.text('Page3.Line1ReadOrder.f3_2')]).toEqual(['00', '1234567']);
    nothingSigned('940', read);
  });

  it('adds Schedule A when people worked in several states, and leaves it off for one', async () => {
    const several = { ...form940([stub('worker-1', '2026-03-13', 500_000)]), states: ['IL', 'MT', 'NC', 'NJ'] };
    const input = { year: 2026, quarter: 0, filer, draft: false };
    const pages = async (figures: typeof several) => (await PDFDocument.load(await fillOfficialForm('940', { ...input, figures }))).getPageCount();
    expect(await pages(several)).toBe(4);
    expect(await pages({ ...several, states: ['NC'] })).toBe(3);
    await expect(fillOfficialForm('940', { ...input, figures: { ...several, states: ['NC', 'ZZ'] } })).rejects.toThrow(/not on Schedule A/);
    if (process.env.FORM_SAMPLES) writeFileSync(`${process.env.FORM_SAMPLES}/940-schedule-a.pdf`, await fillOfficialForm('940', { ...input, figures: several }));
  });

  it('spells out one state and skips the quarters at $500 or less', async () => {
    const read = await fill('940', form940([stub('worker-1', '2026-03-13', 500_000)], { deposits: deposit(4_000) }));
    expect([read.text('Page1.f1_12'), read.text('Page1.f1_13')]).toEqual(['N', 'C']);
    expect(read.ticked).toEqual([]);
    expect([read.money('Page1.f1_32'), read.money('Page1.f1_34'), read.money('Page1.f1_36'), read.money('Page1.f1_38')]).toEqual([3_000, 4_000, null, 1_000]);
    expect([4, 6, 8, 10, 12].map((i) => read.text(`Page2.f2_${i}`))).toEqual(Array(5).fill(''));
    expect(read.money('Page3.f3_3')).toBeNull();
  });

  it('leaves the lines that wait for Schedule A blank in a credit reduction state', async () => {
    const figures = form940([stub('worker-1', '2026-03-13', 500_000, { state: rules.futaCreditReductionStates[0] })]);
    const read = await fill('940', figures, { draft: true });
    expect(read.ticked).toEqual(['Page1.c1_7']);
    expect([30, 32, 36, 38].map((box) => read.text(`Page1.f1_${box}`))).toEqual(Array(4).fill(''));
    expect(read.money('Page1.f1_24')).toBe(3_000);
  });

  it('names no state when all wages were excluded from state unemployment tax', async () => {
    const read = await fill('940', form940([stub('worker-1', '2026-03-13', 500_000)], { stateUnemployment: 'all-excluded' }));
    expect([read.text('Page1.f1_12'), read.text('Page1.f1_13')]).toEqual(['', '']);
    expect([read.money('Page1.f1_26'), read.money('Page1.f1_32')]).toEqual([27_000, 30_000]);
  });
});

describe('Form 941 on the IRS form', () => {
  it('puts every figure in its box for a monthly depositor', async () => {
    const figures = form941(team, 2);
    const read = await fill('941', figures);
    expect(read.ticked).toEqual(['Page1.Header.ReportForQuarter.c1_1[1]', 'Page2.c2_1[1]', 'Page3.Line3_ReadOrder.c4_1[1]']);
    expect(read.text('Page1.f1_12')).toBe('14');
    expect([1, 2, 3, 5, 6, 7, 8].map((i) => read.text(`Page1.Header.EntityArea.f1_${i}`))).toEqual(['00', '1234567', 'Example Widgets Inc', '100 Sample Street, Suite 5', 'Exampleton', 'NC', '00001-0002']);
    const boxes = { '2': 13, '3': 15, '5a': 17, '5a-tax': 19, '5c': 25, '5c-tax': 27, '5e': 33, '6': 37, '7': 39, '10': 45, '12': 49, '13': 51, '14': 53 } as const;
    for (const [key, box] of Object.entries(boxes)) expect([key, n(read.money(`Page1.f1_${box}`))]).toEqual([key, figures.lines[key as keyof typeof boxes].cents]);
    const at = (box: number): number => n(read.money(`Page1.f1_${box}`));
    expect(at(19) + at(23) + at(27) + at(31)).toBe(at(33));
    expect(at(15) + at(33) + at(35)).toBe(at(37));
    expect(at(37) + at(39) + at(41) + at(43)).toBe(at(45));
    expect(at(45) - at(47)).toBe(at(49));
    expect(at(49) - at(51)).toBe(at(53));
    expect([1, 3, 5].map((i) => n(read.money(`Page2.f2_${i}`)))).toEqual(figures.months);
    expect(read.money('Page2.f2_7')).toBe(at(49));
    expect(read.money('Page3.f4_2')).toBe(at(53));
    expect([read.text('Page3.f1_3'), read.text('Page3.f4_5'), read.text('Page3.f4_6')]).toEqual(['Example Widgets Inc', '100 Sample Street, Suite 5', 'Exampleton, NC 00001-0002']);
    nothingSigned('941', read);
  });

  it('picks the deposit schedule box and fills months only for a monthly depositor', async () => {
    const months = (read: Read): string[] => [1, 3, 5, 7].map((i) => read.text(`Page2.f2_${i}`));
    const small = await fill('941', form941([stub('worker-1', '2026-07-10', 300_000)], 3));
    expect(small.ticked).toEqual(['Page1.Header.ReportForQuarter.c1_1[2]', 'Page2.c2_1', 'Page3.Line3_ReadOrder.c4_1[2]']);
    expect(months(small)).toEqual(['', '', '', '']);
    const semiweekly = await fill('941', form941(team, 4, { lookbackTax: 6_000_000 }));
    expect(semiweekly.ticked).toEqual(['Page1.Header.ReportForQuarter.c1_1[3]', 'Page2.c2_1[2]', 'Page3.Line3_ReadOrder.c4_1[3]']);
    expect(months(semiweekly)).toEqual(['', '', '', '']);
    const unknown = await fill('941', form941(team, 1, { lookbackTax: null }), { draft: true });
    expect(unknown.ticked).toEqual(['Page1.Header.ReportForQuarter.c1_1', 'Page3.Line3_ReadOrder.c4_1']);
    expect(months(unknown)).toEqual(['', '', '', '']);
  });

  it('leaves the head count blank until it is known, and writes zero when it is zero', async () => {
    expect((await fill('941', form941(team, 1, { activeOnThe12th: null }))).text('Page1.f1_12')).toBe('');
    expect((await fill('941', form941(team, 1, { activeOnThe12th: 0 }))).text('Page1.f1_12')).toBe('0');
  });

  it('refuses figures for another quarter', async () => {
    await expect(fillOfficialForm('941', { year: 2026, quarter: 1, filer, figures: form941(team, 2), draft: false })).rejects.toThrow('another period');
  });
});

describe('every official form', () => {
  const figures = { '944': form944(team), '940': form940(team), '941': form941(team, 1) };

  it.each(OFFICIAL_FORMS)('keeps %s fillable, with each value drawn and no XFA left', async (form) => {
    const { doc, filled } = await fill(form, figures[form]);
    const acroForm = doc.catalog.getAcroForm();
    expect(acroForm?.dict.get(PDFName.of('XFA'))).toBeUndefined();
    expect(doc.catalog.get(PDFName.of('Perms'))).toBeUndefined();
    const drawn = doc
      .getForm()
      .getFields()
      .filter((f) => filled.includes(short(f.getName())));
    expect(drawn.length).toBeGreaterThan(20);
    for (const f of drawn) {
      expect(f.isReadOnly()).toBe(false);
      for (const w of f.acroField.getWidgets()) expect(w.getAppearances()?.normal).toBeInstanceOf(PDFStream);
    }
  });

  it.each(OFFICIAL_FORMS)('adds the draft line to %s only when asked', async (form) => {
    const plain = (await fill(form, figures[form])).doc.getPages().map((p) => p.node.normalizedEntries().Font.keys().length);
    const draft = (await fill(form, figures[form], { draft: true })).doc.getPages().map((p) => p.node.normalizedEntries().Font.keys().length);
    expect(draft).toEqual(plain.map((count) => count + 1));
  });

  it.each(OFFICIAL_FORMS)('leaves the company boxes of %s blank when they are not known', async (form) => {
    const empty = { name: '', ein: '', address: { line1: '', city: '', state: '', zip: '' }, contactName: '', contactPhone: '' };
    const { filled } = await fill(form, figures[form], { filer: empty, draft: true });
    expect(filled.filter((name) => /EntityArea|EIN_Number|ReadOrder|Page2\.f2_(1|2|3)$|Page3\.f3_[567]$/.test(name) && !(form === '941' && /^Page2\.f2_/.test(name)))).toEqual([]);
  });

  it('fits long and accented names', async () => {
    const long = { ...filer, name: 'Éxample Łong Widgets and Made-up Goods Company of Somewhere Far Away Incorp' };
    const { text } = await fill('940', figures['940'], { filer: long });
    expect(text('Page1.EntityArea.f1_3')).toBe('Éxample ?ong Widgets and Made-up Goods Company of Somewhere Far Away Incorp');
  });

  it('says so when Books has no form for the year', async () => {
    const old = { ...figures['944'], year: 2020 };
    await expect(fillOfficialForm('944', { year: 2020, quarter: 0, filer, figures: old, draft: false })).rejects.toThrow('Books does not have the 2020 Form 944.');
  });
});

describe('the form from what Books holds', () => {
  const answers: StoredAnswer[] = [
    { topic: '944:2026', subject: 'toldToFile', value: true, setBy: 'u1' },
    { topic: '944:2026', subject: 'lookbackTax', value: 0, setBy: 'u1' },
    { topic: '944:2026', subject: 'deposits', value: [{ date: '2026-06-15', cents: 500_000, confirmation: 'made-up' }], setBy: 'u1' },
  ];
  const books = (known: StoredAnswer[], ein: string | undefined = '00-1234567', saved = true): Filings => {
    const { ein: _ein, ...data } = filer;
    const store: Partial<EfileStore> = {
      pay: async () => team as Awaited<ReturnType<EfileStore['pay']>>,
      answers: async (_org, topics) => known.filter((a) => topics.includes(a.topic)),
      profiles: async () => (saved ? [{ kind: 'filer', subjectId: 'self', data, secret: ein ? JSON.stringify({ tin: ein.replace('-', '') }) : null, updatedBy: 'u1' }] : []),
    };
    return new Filings(store as EfileStore, { seal: (t) => t, open: (t) => t });
  };
  const read = async (data: Uint8Array) => {
    const form = (await PDFDocument.load(data)).getForm();
    return (name: string): string => form.getTextField(`topmostSubform[0].Page1[0].${name}[0]`).getText() ?? '';
  };

  it('is ready to sign once nothing is missing', async () => {
    const { name, data, draft } = await books(answers).officialForm('o', '944', 2026, 0);
    expect([name, draft]).toEqual(['Form-944-2026.pdf', false]);
    const box = await read(data);
    expect([box('EntityArea[0].EIN_F944[0].f1_1'), box('EntityArea[0].EIN_F944[0].f1_2'), box('f1_44'), box('f1_45')]).toEqual(['00', '1234567', '5,000', '00']);
  });

  it('is a draft while an answer, the EIN or the company details are missing', async () => {
    expect((await books([]).officialForm('o', '944', 2026, 0)).draft).toBe(true);
    const noEin = await books(answers, '').officialForm('o', '944', 2026, 0);
    expect([noEin.name, noEin.draft, (await read(noEin.data))('EntityArea[0].EIN_F944[0].f1_2')]).toEqual(['Form-944-2026-draft.pdf', true, '']);
    const noFiler = await books(answers, '', false).officialForm('o', '944', 2026, 0);
    expect([noFiler.draft, (await read(noFiler.data))('EntityArea[0].f1_3')]).toEqual([true, '']);
  });

  it('fills the 940 and a quarter of the 941 too', async () => {
    expect((await books([]).officialForm('o', '940', 2026, 3)).name).toBe('Form-940-2026-draft.pdf');
    expect((await books([]).officialForm('o', '941', 2026, 3)).name).toBe('Form-941-2026-Q3-draft.pdf');
  });

  it('refuses an unknown form or quarter', async () => {
    await expect(books(answers).officialForm('o', '1120', 2026, 0)).rejects.toThrow(FilingError);
    await expect(books(answers).officialForm('o', '../944', 2026, 0)).rejects.toThrow(FilingError);
    for (const quarter of [0, 5, 1.5]) await expect(books(answers).officialForm('o', '941', 2026, quarter)).rejects.toThrow('Pick a quarter.');
  });
});
