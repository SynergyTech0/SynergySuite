export type Direction = 'CREDIT' | 'DEBIT';
export type HoldReason = 'person' | 'personal' | 'transfer' | 'payout' | 'returned' | 'health' | 'unclear';

const LEAD =
  /^(?:(?:pos|debit card|check ?card|visa|mobile|recurring|electronic|web authorized|online|purchase|withdrawal|deposit|payment|pmt|pmnt sent|pmnt rcvd|purchase authorized on|ach|signature|pin|debit|credit|pre-?authorized|external|transfer(?= stripe))\b[\s:.-]*|\d[\d/.-]*\s+)+/i;
const NOISE: RegExp[] = [
  /\bckcd\b.*$/i,
  /\bconf(?:irmation)?\s*#.*$/i,
  /\b(?:co )?id:\s*\S+/gi,
  /\bindn:.*?(?=\bco id:|$)/gi,
  /\b(?:ccd|ppd|recurring)\b/gi,
  /\bref(?:erence)?\s*[#:]?\s*\S*\d\S*/gi,
  /\bst-[a-z0-9]{8,}\b/gi,
  /\S+@\S+/g,
  /[x*#]{3,}\d*/gi,
  /\b\d{1,2}[/-]\d{1,2}(?:[/-]\d{2,4})?\b/g,
  /[#*]?\b(?=[a-z0-9-]*\d{3})[a-z0-9-]{4,}\b/gi,
  /#?\b\d{3,}\b/g,
];

export function cleanText(description: string): string {
  let text = description.replace(/[^\x20-\x7e]/g, ' ');
  for (const re of NOISE.slice(0, 5)) text = text.replace(re, ' ');
  text = text.replace(/\s+/g, ' ').trim();
  const bare = text.replace(LEAD, '');
  if (/[a-z]{3}/i.test(bare)) text = bare;
  for (const re of NOISE.slice(5)) text = text.replace(re, ' ');
  return text
    .replace(/["`<>{}[\]\\;]/g, ' ')
    .replace(/\bdes:/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 80);
}

const PERSON = /\b(?:zelle|venmo|cash ?app)\b/i;
export const isPersonPayment = (description: string) => PERSON.test(description);
const RESELLER = /^(?:sq|tst|sp|spi|pp|paypal|py|fs|in|ic|dd|clv|google pay|apple pay)\s*\*\s*/i;

export function vendorKey(description: string): string | null {
  if (PERSON.test(description)) {
    const who = cleanText(description)
      .toUpperCase()
      .split(/[^A-Z']+/)
      .filter((w) => w.length > 1 && !['PAYMENT', 'TO', 'FROM', 'INST', 'PMNT', 'RCVD', 'SENT', 'FOR'].includes(w));
    return who.length > 1 ? who.slice(0, 5).join(' ') : null;
  }
  const text = cleanText(description).replace(RESELLER, '').toUpperCase();
  const words = text
    .replace(/['.]/g, '')
    .split(/[\s*,/:#]+/)
    .filter((w, i) => /[A-Z]{2}/.test(w) && (i === 0 || !/\d/.test(w)) && !['THE', 'INC', 'LLC', 'CO', 'CORP'].includes(w));
  if (!words.length || /^(CHECK|DEPOSIT|COUNTER|ATM|CASH|WITHDRAWAL|TRANSFER|RETURN|REVERSAL|MOBILE|BRANCH|MISC)$/.test(words[0])) return null;
  return words.slice(0, 2).join(' ');
}

const HEALTH =
  /\b(?:patients?|clinics?|medical|medicine|health ?care|hospital|dental|dentist|orthodont\w*|pharmacy|therap\w+|counseling|psych\w*|urgent care|pediatric\w*|dermatolog\w*|optometr\w*|labcorp|quest diagnostics|copay|dpc|dds|walgreens|rite aid|cvs)\b/i;
const RETURNED = /\b(?:return of posted|returned (?:item|check)|chargeback|reversal)\b/i;
const PROCESSOR = /\b(?:stripe|square inc|shopify payments|paypal (?:transfer|inst xfer))\b/i;
const TRANSFER =
  /\b(?:transfer|xfr|xfer|loan|line of credit|capital contribution|owner|shareholder|payment thank you|autopay|credit card (?:pmt|payment)|card (?:pmt|payment)|epay)\b/i;
const PERSONAL =
  /\b(?:food lion|harris teeter|publix|kroger|aldi|lidl|trader joe|whole foods|piggly wiggly|instacart|grocer\w*|supermarket|wal-?mart|target|sams club|costco|netflix|hulu|disney ?(?:plus|\+)|spotify|playstation|nintendo|xbox|steam(?:games)?|salon|barber|nails|spa|petco|petsmart|old navy|marshalls|tj ?maxx|ross stores|nike|sephora|ulta|atm|cash withdrawal|planet fitness|tinder|vape|tobacco|liquor|abc store)\b/i;

export const processorOf = (description: string): string | null => {
  if (PERSON.test(description) || RETURNED.test(description) || /\bfees?\b/i.test(description)) return null;
  const name = PROCESSOR.exec(description)?.[0].toUpperCase();
  return !name || name.startsWith('PAYPAL INST') ? null : name.split(' ')[0];
};

export const isPayout = (description: string, direction: Direction) =>
  direction === 'CREDIT' && PROCESSOR.test(description) && !RETURNED.test(description) && !PERSON.test(description);

export function holdReason(description: string, direction: Direction): HoldReason | null {
  if (PERSON.test(description)) return 'person';
  if (RETURNED.test(description)) return 'returned';
  if (PROCESSOR.test(description) && !/\bfees?\b/i.test(description)) return 'payout';
  if (HEALTH.test(description)) return 'health';
  if (TRANSFER.test(description)) return 'transfer';
  if (direction === 'DEBIT' && PERSONAL.test(description)) return 'personal';
  if (!vendorKey(description)) return 'unclear';
  return null;
}
