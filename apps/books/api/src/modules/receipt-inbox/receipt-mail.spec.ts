import { docNumber, isReceipt, mayBeReceipt, paidWith, readMail, toCents } from './receipt-mail';

const at = new Date('2026-12-10T17:04:00Z');
const read = (subject: string, text = '', from = 'billing@acme.example', fromName = 'Acme Billing', fileNames: string[] = []) =>
  readMail({ from, fromName, subject, text, receivedAt: at, fileNames });

describe('money', () => {
  it('reads both number styles', () => {
    expect(toCents('1,234.50')).toBe(123450);
    expect(toCents('1.234,50')).toBe(123450);
    expect(toCents('2,52')).toBe(252);
    expect(toCents('200')).toBe(20000);
    expect(toCents('1,234')).toBe(123400);
  });

  it('takes the total, not the subtotal, tax or a balance', () => {
    const text = 'Plan $20.00\nSubtotal: $20.00\nTax: $1.35\nTotal: $21.35\nAccount balance $900.00\nPayment method: Visa-1234';
    expect(read('Your receipt from Acme #20-11', text)).toMatchObject({ kind: 'RECEIPT', cents: 2135, currency: 'USD', paidWith: 'Visa ending 1234' });
  });

  it('leaves the amount empty when the mail has none', () => {
    expect(read('Your Acme invoice 12345678 has arrived', 'See the attached PDF.')).toMatchObject({ kind: 'INVOICE', cents: null, docNumber: '12345678' });
  });

  it('keeps other currencies apart', () => {
    expect(read('Invoice 88812', 'Total amount due €40,00')).toMatchObject({ cents: 4000, currency: 'EUR' });
  });
});

describe('kind of mail', () => {
  it.each([
    ['Your receipt from Acme, Inc #1234-5678', 'RECEIPT'],
    ['Renewal receipt for order #5550012345.', 'RECEIPT'],
    ['You spent $31.40 at Paper Shop', 'RECEIPT'],
    ['Acme Cloud Inc.: Your Invoice # INV00012345', 'INVOICE'],
    ['Your refund of $20.00', 'REFUND'],
    ['Payment reminder for invoice # INV00067890', 'NOTICE'],
    ['$200.00 payment to Acme was unsuccessful', 'NOTICE'],
    ['Your invoice is 7 days past due', 'NOTICE'],
    ['Your card was declined', 'NOTICE'],
    ['Lunch on Friday?', 'OTHER'],
  ])('%s', (subject, kind) => {
    expect(read(subject).kind).toBe(kind);
  });
});

describe('vendor and number', () => {
  it('names the shop behind a wallet or app store', () => {
    expect(read('You spent $31.40 at Paper Shop', '', 'cash@square.com', 'Cash App').vendor).toBe('Paper Shop');
    expect(
      read('Your Google Play Order Receipt from Dec 9, 2026', "You've made a subscription purchase from Storage LLC on Google Play.", 'googleplay-noreply@google.com', 'Google Play').vendor,
    ).toBe('Storage LLC');
    expect(read('Your receipt from Acme, Inc #1234-5678').vendor).toBe('Acme, Inc');
    expect(read('Invoice 88812').vendor).toBe('Acme');
    expect(read('Invoice 88812', '', 'no-reply@acme.example', '').vendor).toBe('Acme');
  });

  it('reads the number and not a date', () => {
    expect(docNumber('Order number: GPA.1234-5678-9012-34567..1')).toBe('GPA.1234-5678-9012-34567..1');
    expect(docNumber('Invoice from 2026-12-10')).toBe(null);
    expect(docNumber('Order details inside. Order number 5551234')).toBe('5551234');
  });

  it('takes the card that was charged, not the one that failed', () => {
    expect(paidWith("We weren't able to use the Visa-7777; we instead charged your Mastercard-1234.\nPayment method: Mastercard-1234")).toBe('Mastercard ending 1234');
    expect(paidWith('We have billed your MASTERCARD card ending with the last two digits: 34 for the amount')).toBe('Mastercard ending 34');
    expect(paidWith('Thank you')).toBe(null);
  });

  it('reads the original sender of a forwarded receipt', () => {
    const text = [
      '---------- Forwarded message ---------',
      'From: Acme Billing <billing@acme.example>',
      'Date: Thu, Dec 10, 2026',
      'Subject: Your receipt from Acme, Inc #1234-5678',
      'To: <owner@company.example>',
      '',
      'Amount paid $200.00',
    ].join('\n');
    expect(read('Fwd: Your receipt from Acme, Inc #1234-5678', text, 'owner@company.example', 'The Owner')).toMatchObject({
      kind: 'RECEIPT',
      sender: 'billing@acme.example',
      vendor: 'Acme, Inc',
      docNumber: '1234-5678',
      cents: 20000,
    });
  });
});

describe('a mailbox that gets everything', () => {
  const box = 'owner@company.example';
  const may = (subject: string, from = 'billing@acme.example') => mayBeReceipt({ from, subject }, box);

  it('opens receipts and bills only', () => {
    expect(may('Your receipt from Acme, Inc #1234-5678')).toBe(true);
    expect(may('Your Acme Cloud Invoice 555000123456 From 12/10/2026 Has Arrived')).toBe(true);
    expect(may('Fwd: Your receipt from Acme', box)).toBe(true);
    expect(may('Payment reminder for invoice # INV00067890')).toBe(false);
    expect(may('Re: Invoice questions', 'someone@client.example')).toBe(false);
    expect(may('Monthly budget and invoices', 'colleague@company.example')).toBe(false);
    expect(may('Patient invoice')).toBe(false);
    expect(may('Notes from the call')).toBe(false);
  });

  it('keeps it only when the mail holds a real one', () => {
    const keep = (subject: string, text: string, fileNames: string[] = []) =>
      isReceipt(read(subject, text, undefined, undefined, fileNames), { subject, text, fileNames });
    expect(keep('Your receipt from Acme #1234-5678', 'Amount paid $20.00')).toBe(true);
    expect(keep('Your invoice 12345678 has arrived', 'See the attached PDF.', ['invoice.pdf'])).toBe(true);
    expect(keep('still chasing receipts?', 'Our tool brings your workflows together.')).toBe(false);
    expect(keep('Customize your invoices pro style', 'Plans from $30.00 a month')).toBe(false);
    expect(keep('Your receipt from Acme #1234-5678', 'Patient: Ana. Amount paid $20.00')).toBe(false);
  });
});
