import type { ReceiptKind } from './receipt-match';

export type IncomingMail = {
  from: string;
  fromName?: string;
  subject: string;
  text: string;
  receivedAt: Date;
  fileNames?: string[];
};

export type ReadMail = {
  kind: ReceiptKind | 'NOTICE' | 'OTHER';
  vendor: string | null;
  docNumber: string | null;
  cents: number | null;
  currency: string;
  paidWith: string | null;
  date: Date;
  sender: string;
};

const NOTICE =
  /\b(?:payment reminder|reminder|past due|overdue|outstanding|unsuccessful|declined|failed|could(?:n't| not) (?:process|charge)|unable to (?:process|charge|renew)|problem with your payment|update your (?:payment|billing)|action (?:required|needed)|suspend\w*|paused|will (?:be charged|renew)|upcoming|expir\w+|collections?|final notice|cancell?ed)\b/i;
const REFUND = /\b(?:refund(?:ed)?|order cancellation receipt|credit note|credit memo|cancellation invoice)\b/i;
const RECEIPT =
  /\b(?:receipt|payment (?:confirmation|received|successful|complete)|thank(?:s| you) for your (?:payment|order|purchase)|order confirmation|your .{0,40}order\b|you (?:paid|sent)|purchase confirmation|renewal confirmation|received your .{0,40}payment|direct deposit|:\s+\$[\d.,]+ USD$|was charged|you spent|thank you for subscribing|payment verification|payment to .{1,60} (?:sent|complete))/i;
const INVOICE = /\b(?:invoice|bill|(?:billing|account|monthly) statement)\b/i;
const PAID = /\b(?:amount paid|paid on|payment method|charged to|payment successful|your card #|total charged|you paid)\b/i;

const CURRENCY: Record<string, string> = { $: 'USD', '€': 'EUR', '£': 'GBP' };
const MONEY = /(?:(US|USD|EUR|GBP|CAD)\s*)?([$€£])\s?(\d{1,3}(?:[ ,.]\d{3})*(?:[.,]\d{2})|\d+(?:[.,]\d{2})?)(?!\d)|\b(\d{1,3}(?:,\d{3})*\.\d{2})\s?(USD|EUR|GBP|CAD)\b/g;

const LABELS: [RegExp, number][] = [
  [/\b(?:amount paid|total paid|total charged|amount charged|you paid|you sent|you spent|payment amount|paid)\b\W*$/i, 60],
  [/\b(?:grand total|order total|invoice total|total amount|amount due|balance due|total due)\b\W*$/i, 50],
  [/\b(?<!sub)(?<!sub )total\b[^\d$€£]{0,24}$/i, 45],
  [/\b(?:invoice|amount|payment|charge[ds]?|refund(?:ed)?)\b[^\d$€£]{0,60}$/i, 25],
];
const WRONG = /\b(?:subtotal|sub-total|tax|shipping|discount|savings?|saved|credit(?:s)? remaining|balance|limit|was|save|up to|convenience fee|tip)\b[^\d$€£]{0,16}$/i;

export function toCents(text: string): number | null {
  const m = /^(\d[\d ,.]*?)(?:[.,](\d{2}))?$/.exec(text.trim());
  if (!m) return null;
  const whole = m[1].replace(/[ ,.]/g, '');
  const cents = Number(whole) * 100 + Number(m[2] ?? 0);
  return Number.isSafeInteger(cents) ? cents : null;
}

function amount(mail: { subject: string; text: string }): { cents: number; currency: string } | null {
  const text = `${mail.subject}\n${mail.text}`.replace(/[\u200b-\u200f\u00ad\ufeff]/g, '').replace(/[|*_\t\u00a0]+/g, ' ');
  let best: { cents: number; currency: string; points: number } | null = null;
  const seen = new Map<number, number>();
  for (const m of text.matchAll(MONEY)) {
    const cents = toCents(m[3] ?? m[4]);
    if (!cents) continue;
    seen.set(cents, (seen.get(cents) ?? 0) + 1);
    const before = text.slice(Math.max(0, m.index - 90), m.index).replace(/\s+/g, ' ');
    const label = WRONG.test(before) ? -40 : Math.max(0, ...LABELS.filter(([re]) => re.test(before)).map(([, n]) => n));
    const points = label + (m.index < mail.subject.length ? 30 : 0) + Math.min(10, seen.get(cents)! * 3) + 1 / (m.index + 2);
    if (!best || points > best.points) best = { cents, currency: m[5] ?? m[1]?.replace('US', 'USD').slice(0, 3) ?? CURRENCY[m[2]], points };
  }
  return best && { cents: best.cents, currency: best.currency === 'USDD' ? 'USD' : best.currency };
}

const NUMBER =
  /\b(?:receipt|invoice|order|confirmation|transaction|reference|trip)\s*(?:number|no\.?|id|code)?\s*[:#]*\s*#?\s*((?=[A-Z0-9._-]*\d)[A-Z0-9][A-Z0-9._-]{4,39})/gi;

export function docNumber(text: string): string | null {
  for (const [, found] of text.replace(/\u00a0/g, ' ').matchAll(NUMBER)) {
    const digits = found.replace(/\D/g, '').length;
    if (digits >= 3 && !/^\d{1,2}[/-]\d{1,2}/.test(found) && !/^20\d\d(?:-\d\d){0,2}$/.test(found)) return found.replace(/[._-]+$/, '');
  }
  return null;
}

const SUBJECT_NUMBER = /\b(?:receipt|invoice|order)\b[^#\n]{0,80}#\s?((?=[A-Z0-9-]*\d)[A-Z0-9][A-Z0-9-]{4,39})\b/i;

const CARD =
  /\b(visa|mastercard|amex|american express|discover|debit card|credit card|card|bank account|payment method)\b[^\n\d]{0,24}?(?:ending(?: in| with the last two digits)?|[-#*x•.]+)\s*[:#]?\s*\*?(\d{4}|\d{2}(?=\D))\b/gi;

export function paidWith(text: string): string | null {
  const labelled = /\b(?:payment method|(?:instead )?charged (?:to )?your|paid with|charged to)\s*:?\s*([^\n]{3,80})/gi;
  const parts = [...text.matchAll(labelled)].map((m) => m[1].split(';')[0]).reverse();
  for (const part of [...parts.flatMap((p) => [p, `card ${p}`]), text]) {
    const card = [...part.matchAll(CARD)].pop();
    if (!card) continue;
    const name = /^payment/i.test(card[1]) ? 'Card' : card[1][0].toUpperCase() + card[1].slice(1).toLowerCase();
    return `${name} ending ${card[2]}`;
  }
  const loose = /\b(?:ending(?: in)?|\*{1,4}|•{2,4}|x{2,4})\s?-?\s?(\d{4})\b/i.exec(text)?.[1];
  if (loose) return `Card ending ${loose}`;
  const wallet = /\b(paypal|cash app card|cash balance|venmo balance)\b/i.exec(text)?.[1];
  return wallet ? wallet.replace(/^./, (c) => c.toUpperCase()) : null;
}

const forwarded = /(?:^|\n)\s*(?:-+ ?(?:forwarded|original) message ?-+|begin forwarded message:)?\s*\n?\s*\**from:\**\s*"?([^"<\n]*?)"?\s*[<[(]?(?:mailto:)?([\w.+-]+@[\w.-]+\.\w+)[^\n]*\n(?:[^\n]*\n){0,4}?\s*\**subject:\**\s*([^\n]+)/i;

const SENDER_NAMES = /\b(?:no-?reply|do not reply|billing|receipts?|invoices?|payments?|accounting|support|customer (?:service|care|support)|notifications?|service|team|via .*|the)\b/gi;

const NAMED: [RegExp, 'subject' | 'text'][] = [
  [/\breceipt from (?!\w{3,9} \d{1,2},)([^#[\n]{2,60}?)\s*(?:#|\[|$)/i, 'subject'],
  [/\byou (?:spent|paid|sent)\s+[$€£]?[\d.,]+\s+(?:at|to)\s+([^\n]{2,80}?)\s*$/i, 'subject'],
  [/\byou paid ([A-Z][^\n$€£]{1,60}?)\s+[$€£]/i, 'subject'],
  [/\bpayment to ([A-Z][^#[\n]{1,60}?)\s*(?:was|is|has|$)/i, 'subject'],
];
const THROUGH: [RegExp, RegExp][] = [
  [/@google\.com$/i, /\b(?:purchase|subscription|order|pre-order)\b[^\n.]{0,20}? from ([^\n]{2,60}?) on Google Play\b/i],
  [/@paypal\.com$/i, /\b(?:payment|you (?:sent|paid)[^\n]{0,40}?) to ([A-Z][^\n(]{1,60}?)\s*(?:\(|\n|\.?\s*$)/m],
  [/@(?:square\.com|cash\.app)$/i, /\byou (?:sent|paid) ([A-Z][^\n$]{0,60}?)\s+\$/i],
];

export function vendorFrom(mail: { from: string; fromName?: string; subject: string; text: string }): string | null {
  const tidy = (s: string) => s.replace(/\s+/g, ' ').replace(/[,.\s-]+$/, '').trim().slice(0, 120);
  for (const [re] of NAMED) {
    const name = re.exec(mail.subject.trim())?.[1];
    if (name) return tidy(name);
  }
  for (const [host, re] of THROUGH) {
    const name = host.test(mail.from) ? re.exec(mail.text.slice(0, 4000))?.[1] : undefined;
    if (name) return tidy(name);
  }
  const shown = tidy((mail.fromName ?? '').replace(SENDER_NAMES, ' ').replace(/^[\s,&-]+/, ''));
  if (/[a-z]{2}/i.test(shown) && !shown.includes('@')) return shown;
  const host = mail.from.split('@')[1]?.split('.').slice(-2)[0];
  return host ? host[0].toUpperCase() + host.slice(1) : null;
}

export function readMail(mail: IncomingMail): ReadMail {
  let { from, fromName, subject, text } = mail;
  const original = /^(?:fwd?|fw):/i.test(subject.trim()) ? forwarded.exec(text) : null;
  if (original) {
    fromName = original[1].trim();
    from = original[2];
    subject = original[3].trim();
    text = text.slice(original.index + original[0].length);
  }
  const files = (mail.fileNames ?? []).join(' ');
  const head = `${subject}\n${files}`;
  const refund = REFUND.test(subject);
  const kind: ReadMail['kind'] =
    NOTICE.test(subject) && !/\breceipt\b/i.test(subject)
      ? 'NOTICE'
      : refund
        ? 'REFUND'
        : RECEIPT.test(subject)
          ? 'RECEIPT'
          : INVOICE.test(head)
            ? PAID.test(text) && !/\bamount due\b/i.test(text)
              ? 'RECEIPT'
              : 'INVOICE'
            : RECEIPT.test(text.slice(0, 3000)) && /[$€£]\s?\d/.test(text)
              ? 'RECEIPT'
              : 'OTHER';
  const found = amount({ subject, text });
  return {
    kind,
    vendor: vendorFrom({ from, fromName, subject, text }),
    docNumber: docNumber(subject) ?? SUBJECT_NUMBER.exec(subject)?.[1] ?? docNumber(text.slice(0, 4000)) ?? docNumber(files.replace(/_/g, ' ')),
    cents: found?.cents ?? null,
    currency: found?.currency ?? 'USD',
    paidWith: paidWith(text),
    date: mail.receivedAt,
    sender: from,
  };
}

const PRIVATE = /\b(?:patients?|medical record|health record|diagnos\w*|prescription|appointment|chart notes?|date of birth|\bdob\b|hipaa|\bphi\b)\b/i;
const CHAT = /^\s*(?:re|aw|sv)\s*:/i;
const domain = (address: string) => address.toLowerCase().split('@')[1] ?? '';

export type Envelope = { from: string; subject: string };

export function mayBeReceipt(mail: Envelope, mailbox: string): boolean {
  if (CHAT.test(mail.subject) || PRIVATE.test(mail.subject)) return false;
  const forwardedByUs = /^\s*(?:fwd?|fw)\s*:/i.test(mail.subject);
  if (domain(mail.from) === domain(mailbox) && !(forwardedByUs && mail.from.toLowerCase() === mailbox.toLowerCase())) return false;
  if (NOTICE.test(mail.subject) && !/\breceipt\b/i.test(mail.subject)) return false;
  return RECEIPT.test(mail.subject) || REFUND.test(mail.subject) || INVOICE.test(mail.subject);
}

export function isReceipt(found: ReadMail, mail: { subject: string; text: string; fileNames?: string[] }): boolean {
  if (found.kind === 'NOTICE' || found.kind === 'OTHER' || PRIVATE.test(mail.text.slice(0, 20_000))) return false;
  const hasPdf = (mail.fileNames ?? []).some((f) => /\.pdf$/i.test(f));
  if (found.kind === 'INVOICE') return found.docNumber !== null && (hasPdf || found.cents !== null);
  return found.cents !== null || (hasPdf && found.docNumber !== null);
}
