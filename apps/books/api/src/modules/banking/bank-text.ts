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

const TO_FROM = String.raw`(?:to|from)\b\s*:?\s*(.+)$`;
const WIRE_TO = new RegExp(String.raw`\b(?:wire|wt|fedwire)\b(?:\s+(?:transfer|xfer|payment|pmt|sent|received|out|in|outgoing|incoming))*\s+${TO_FROM}`, 'i');
const SENT_TO = new RegExp(
  String.raw`^\s*(ach|electronic|instant|rtp|real[- ]?time|fednow|online|mobile|internet|bill ?pay|direct|payroll|paycheck|salary|wages|contractor|employee|vendor|supplier)\b(?:\s+(?:ach|direct|online|banking|transfer|xfer|payment|pmt|withdrawal|deposit|debit|credit|sent|received))*\s+${TO_FROM}`,
  'i',
);
const WIRE = /^\s*(?:[a-z.]+\s+){0,3}?(?:wire|wt|fedwire)\b(?=\s*(?:$|type\b|transfer\b|out\b|in\b|credit\b|debit\b|fed|to\b|from\b|ref\b|via\b|[^a-z&\s]))/i;
const WIRE_IN = /\b(?:wire|wt)\s+(?:transfer\s+)?(?:in|from|credit|received)\b|\bincoming\b|\bfedwire credit\b/i;
const PAID_TO = /(?:\b(?:bnf|beneficiary)\b(?!\s*b(?:k|ank)\b)(?:\s+name)?|\ba\/c)\s*[:=]?\s*(.+)$/i;
const PAID_BY = /(?:\b(?:org|orig|originator)\b(?!\s*b(?:k|ank)\b)(?:\s+name)?|\bb\/o)\s*[:=]?\s*(.+)$/i;
const NAME_ENDS = /\s*(?:[;"(/]|\b(?:id|date|time|trn|obi|memo|det|srf|imad|omad|conf(?:irmation)?|ref(?:erence)?|service ref|snd bk|pmt det|(?:bnf|org) b(?:k|ank))\s*[:=#]|\b(?:ref|conf|memo)\s+\S*\d|\bon\s+\d).*$/i;
const UNNAMED = new Set('WIRE TRANSFER XFER PAYMENT PMT OUT IN OUTGOING INCOMING DOMESTIC INTERNATIONAL FOREIGN INTL CREDIT DEBIT VIA'.split(' '));
const STAFF = /^(?:payroll|paycheck|salary|wages|contractor|employee)$/;
const OWN_ACCOUNT = /^(?:my|your|own|account|acct|chk|checking|sav|savings|card|credit card|debit card|loan|line of credit)\b/i;
const COMPANY =
  /\b(?:inc|llc|llp|pllc|ltd|limited|corp|corporation|co|company|companies|gmbh|group|grp|holdings?|partners|partnership|associates|assoc|network|systems?|services?|svcs?|solutions|technolog(?:y|ies)|tech|software|labs?|media|marketing|consulting|construction|properties|realty|rentals?|management|mgmt|enterprises?|industries|international|bank|credit union|insurance|agency|foundation|trust|fund|capital|ventures|studios?|design|supply|security|logistics|university|college|school|church|city of|county|state of|department|dept|clinics?|health|healthcare|medical|hospital|law|legal|cpa|accounting)\b/i;

export type Payee = { words: string[]; person: boolean; loose: boolean };

export function payeeOf(description: string): Payee | null {
  if (PERSON.test(description) || /\bfees?\b/i.test(description)) return null;
  const text = description.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/[^\x20-\x7e]/g, ' ').replace(/\s+/g, ' ').trim();
  const wire = WIRE.test(text) || WIRE_TO.test(text);
  let name: string | undefined;
  let channel = '';
  if (wire) {
    const labels = WIRE_IN.test(text) ? [PAID_BY, PAID_TO] : [PAID_TO, PAID_BY];
    name = labels.map((re) => re.exec(text)?.[1]).find(Boolean) ?? WIRE_TO.exec(text)?.[1] ?? text.replace(WIRE, ' ').replace(/^\s*(?:type\s*:\s*wire\s+)?(?:transfer\s+)?(?:out|in|credit|debit)?\b/i, ' ');
  } else {
    const sent = SENT_TO.exec(text);
    if (!sent) return null;
    channel = sent[1].toLowerCase();
    name = sent[2];
  }
  if (!wire && OWN_ACCOUNT.test(name.trim())) return null;
  name = name.trim().replace(NAME_ENDS, '');
  const words = name
    .toUpperCase()
    .replace(/['.]/g, '')
    .split(/[^A-Z0-9&]+/)
    .filter((w) => /[A-Z]{2}/.test(w) && !/\d{3}/.test(w) && !['THE', 'INC', 'LLC', 'CO', 'CORP', 'LTD', 'REF'].includes(w))
    .slice(0, 6);
  if (words.every((w) => UNNAMED.has(w))) words.length = 0;
  return { words, person: (wire || STAFF.test(channel)) && words.length > 0 && !COMPANY.test(name), loose: channel === 'electronic' };
}

export function vendorKey(description: string): string | null {
  if (PERSON.test(description)) {
    const who = cleanText(description)
      .toUpperCase()
      .split(/[^A-Z']+/)
      .filter((w) => w.length > 1 && !['PAYMENT', 'TO', 'FROM', 'INST', 'PMNT', 'RCVD', 'SENT', 'FOR'].includes(w));
    return who.length > 1 ? who.slice(0, 5).join(' ') : null;
  }
  const payee = processorOf(description) ? null : payeeOf(description);
  if (payee) return payee.words.join(' ') || null;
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
  if (payeeOf(description)?.person) return 'person';
  if (!vendorKey(description)) return 'unclear';
  return null;
}
