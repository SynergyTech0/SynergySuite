import { parseCsv, writeCsv } from './csv';
import { fillIrisTemplate, TemplateError, type CsvBatch } from './iris-csv';

const HEADER =
  'Form Type*,Tax Year*,Payer TIN Type*,Payer Taxpayer ID Number*,Payer Name Type*,Payer Business or Entity Name Line 1*,Payer Address Line 1*,Payer City/Town*,Payer State/Province/Territory*,Payer ZIP/Postal Code*,Recipient TIN Type,Recipient Taxpayer ID Number,Recipient Name Type*,Recipient First Name,Recipient Last Name/Surname,Recipient Business or Entity Name Line 1,Recipient Address Line 1*,Recipient City/Town*,Recipient State/Province/Territory*,Recipient ZIP/Postal Code*,Form Account Number,Box 1a - Nonemployee compensation,Box 4 - Federal income tax withheld,Box 5 - State tax withheld\r\n';

const batch = (count = 1): CsvBatch => ({
  taxYear: 2026,
  form: '1099-NEC',
  rowsPerFile: 250,
  payer: { tin: '12-3456789', tinType: 'EIN', businessName: 'Sample Co., Inc.', address: { line1: '1 Main St.', city: 'Raleigh', state: 'nc', zip: '27601' } },
  records: Array.from({ length: count }, (_, i) => ({
    accountNumber: `V${i}`,
    recipient: { tin: '123-45-6789', tinType: 'SSN', firstName: 'Ana', lastName: 'Núñez', address: { line1: '2 Elm St #4', city: 'Durham', state: 'NC', zip: '27701-1234' } },
    boxes: { 'NEC-1a': 250_050 },
  })),
});

describe('IRS portal file', () => {
  it('fills the columns the IRS template has, in its order', () => {
    const [file] = fillIrisTemplate(HEADER, batch());
    const [head, row] = parseCsv(file);
    expect(writeCsv([head])).toBe(HEADER);
    const by = Object.fromEntries(head.map((h, i) => [h.replace('*', ''), row[i]]));
    expect(by).toMatchObject({
      'Form Type': '1099-NEC',
      'Payer Taxpayer ID Number': '123456789',
      'Payer Business or Entity Name Line 1': 'Sample Co, Inc',
      'Payer State/Province/Territory': 'NC',
      'Recipient Last Name/Surname': 'Nunez',
      'Recipient Address Line 1': '2 Elm St 4',
      'Recipient ZIP/Postal Code': '277011234',
      'Box 1a - Nonemployee compensation': '2500.50',
      'Box 4 - Federal income tax withheld': '',
      'Box 5 - State tax withheld': '',
    });
  });

  it('splits after 250 forms', () => {
    const files = fillIrisTemplate(HEADER, batch(251));
    expect(files.map((f) => parseCsv(f).length - 1)).toEqual([250, 1]);
  });

  it('stops at a required column it does not know', () => {
    expect(() => fillIrisTemplate(HEADER.replace('Form Account Number', 'New Thing*'), batch())).toThrow('New Thing');
  });

  it('stops when the template cannot carry an amount', () => {
    expect(() => fillIrisTemplate(HEADER.replace('Box 1a - Nonemployee compensation', 'Box 9'), batch())).toThrow(TemplateError);
  });

  it('refuses a bad tax number without repeating it', () => {
    const b = batch();
    b.records[0].recipient.tin = '000-12-3456';
    expect(() => fillIrisTemplate(HEADER, b)).toThrow(/^V0: No Social Security number starts with those digits\.$/);
  });
});
