import { cleanText, isPersonPayment, payeeOf } from './bank-text';

const STATES = new Set(
  'AL AK AZ AR CA CO CT DE FL GA HI ID IL IN IA KS KY LA ME MD MA MI MN MS MO MT NE NV NH NJ NM NY NC ND OH OK OR PA RI SC SD TN TX UT VT VA WA WV WI WY DC'.split(' '),
);
const CITY_START = new Set('SAN LOS LAS NEW SANTA FORT FT ST SAINT PORT LAKE EL MOUNTAIN PALO NORTH SOUTH EAST WEST SALT CEDAR GRAND MYRTLE HIGH ROCKY CHAPEL CAPE LONG VIRGINIA KANSAS COLORADO OKLAHOMA'.split(' '));
const AGENT = /^(?:speedpay|shoppay|shop ?pay|mindbody|paypal|doordash|toast|google pay|apple pay|bill\.com|clover|shopify)\s*\*\s*|^(?!ATT|AT&T|AMZ|UBER|ZOOM|HULU|MSFT|USPS|IBM|UPS|AWS)[a-z]{2,4}\s*\*\s*|^(?:sq|tst|sp|py|pp)\s+(?=[a-z]{3})/i;
const FILLER = new Set(
  'THE INC LLC LTD CO CORP COMPANY LP LLP PLLC PC USA US STORE STORES AND SUPERCENTER ONLINE WEB WWW HTTPS BILL BILLPAY BILLING PAYMENT PAYMENTS PMT PYMT AUTOPAY SUBSCRIPTION SUBSCR RECURRING PURCHASE POS DES ID INDN PPD CCD TEL HELP SVC SVCS SERVICE SERVICES'.split(' '),
);
const ALIASES: [RegExp, string][] = [
  [/^APPLE ?(COM)? BILL\b.*$/, 'APPLE BILLING'],
  [/^APPLE (ONLINE )?STORE\b/, 'APPLE RETAIL'],
  [/^SHELL (OIL|SERVICE)\b/, 'SHELLOIL'],
  [/^GOOGLE (GSUITE|G SUITE|WORKSPACE)\b/, 'GOOGLE WORKSPACE'],
  [/^GOOGLE (ADS|ADWORDS)\b/, 'GOOGLE ADS'],
  [/^WAL WAL ?MART\b/, 'WALMART'],
  [/^(AMAZON WEB|AMAZON AWS|AMZN AWS|AWS)\b/, 'AWS'],
  [/^(AMZN|AMAZON) ?(COM)?( ?(MKTPL?|MKTPLACE|MARKETPLACE|RETAIL|DIGITAL))?\b(?! PRIME)/, 'AMAZON'],
  [/^(WM|WMT|WAL ?MART)\b/, 'WALMART'],
  [/^(MSFT|MICROSOFT)\b/, 'MICROSOFT'],
  [/^(FACEBK|FACEBOOK|META PLATFORMS)\b/, 'FACEBOOK'],
  [/^(AMERICAN AIR(LINES)?)\b/, 'AMERICAN AIRLINES'],
  [/^DELTA AIR( LINES)?\b/, 'DELTA AIRLINES'],
  [/^UNITED AIR(LINES)?\b/, 'UNITED AIRLINES'],
  [/^STATE FARM\b/, 'STATEFARM'],
  [/^(VZWRLSS|VZW|VERIZON)\b/, 'VERIZON'],
  [/^(ATT|AT&T|AT T)\b/, 'ATT'],
  [/^(FEDEX|FEDERAL EXPRESS)\b/, 'FEDEX'],
  [/^(CHARTER COMM\w*|SPECTRUM)\b/, 'SPECTRUM'],
  [/^(SBUX|STARBUCKS)\b/, 'STARBUCKS'],
  [/^(AMEX|AMERICAN EXP(RESS)?)\b/, 'AMERICANEXPRESS'],
  [/^(UHC|UNITED ?HEALTH ?CARE)\b/, 'UNITEDHEALTHCARE'],
];
const BRANDS = new Set(
  'ADOBE AMERICANEXPRESS ATLASSIAN AWS CANVA CHEVRON CLOUDFLARE COSTCO DIGITALOCEAN DOMINOS DROPBOX EXXON EXXONMOBIL FACEBOOK FEDEX FIGMA GITHUB GITLAB GODADDY HETZNER HUBSPOT INTUIT IONOS LINKEDIN LOWES MAILCHIMP MCDONALDS NAMECHEAP NETFLIX NOTION OPENAI OPENROUTER SHELLOIL SLACK SPECTRUM SPOTIFY STARBUCKS STATEFARM  TWILIO UPS USPS VERCEL VERIZON WALGREENS WALMART ZOOM ATT TMOBILE'.split(' '),
);
const NOT_A_NAME = /^(?:check|deposit|counter|atm|cash|withdrawal|transfer|return|reversal|branch|misc|wire|overdraft|fee|interest|bkofamerica atm|paypal)\b(?!\s*\*)/i;
const PLACE_WORD = new Set('CREEK RIVER HILL HILLS POINT HARBOR VALLEY OAK OAKS PINE PINES LAKE BAY BEACH ISLAND RIDGE PARK COVE SPRINGS LANDING GROVE FORK MILL BRIDGE STREET MAIN SOUND SHORE WATER TIDE'.split(' '));
const SHARED = new Set(
  'GOOGLE AMAZON APPLE UBER SQUARE PAYPAL STRIPE FIRST UNITED AMERICAN DELTA NATIONAL CITY COUNTY STATE GENERAL COASTAL CAPE CAROLINA WILMINGTON NORTH SOUTH EAST WEST SOUTHERN NORTHERN ATLANTIC PACIFIC GLOBAL FAMILY HOME PREMIER ROYAL GOLDEN SILVER BLUE GREEN BLACK WHITE HARBOR RIVER OCEAN BEACH SUN PORT DUKE CAPITAL LIBERTY CHECK COUNTER RETURN ONLINE TRANSFER'.split(' '),
);

function dropPlace(words: string[]): string[] {
  if (words.length < 2 || !STATES.has(words[words.length - 1])) return words;
  const rest = words.slice(0, words.length > 3 ? -2 : -1);
  return rest.length > 2 && CITY_START.has(rest[rest.length - 1]) ? rest.slice(0, -1) : rest;
}

export function vendorWords(text: string): string[] {
  const plain = text
    .replace(/\bapple\.com\/bill\b/gi, 'APPLE BILL')
    .replace(AGENT, '')
    .replace(/([a-z])([A-Z]{2})\b(?=\s*$)/g, '$1 $2')
    .toUpperCase()
    .replace(/\.(COM|IO|AI|NET|APP|ORG|CO|DEV|CLOUD)\b\S*/g, ' ')
    .replace(/['.]/g, '')
    .replace(/[^A-Z0-9& ]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  const usable = (text: string) => text.split(' ').filter((w, i) => /[A-Z]/.test(w) && (i === 0 || !/\d/.test(w)));
  const named = usable(plain).join(' ');
  for (const [re, name] of ALIASES) {
    if (!re.test(named)) continue;
    const rest = dropPlace(['X', 'X', ...named.replace(re, '').trim().split(' ')]).slice(2);
    return [...name.split(' '), ...rest.filter((w) => w.length > 1 && !FILLER.has(w))];
  }
  const words = usable(dropPlace(plain.split(' ')).join(' '));
  const kept = words.filter((w) => w.length > 1 && !FILLER.has(w));
  return kept.length ? kept : words;
}

export type VendorName = { text: string; words: string[]; person: boolean; exact?: boolean };

const PERSON_WORDS = new Set('PAYMENT TO FROM INST PMNT RCVD SENT VISA DIRECT ADD MEMO ZELLE VENMO CASH APP CASHAPP TRANSFER'.split(' '));

function personName(description: string): VendorName | null {
  const channel = /zelle|venmo|cash ?app/i.exec(description)![0].toUpperCase().replace(' ', '');
  const who = cleanText(description)
    .toUpperCase()
    .replace(/\s+FOR\s.*$/, '')
    .split(/[^A-Z']+/)
    .filter((w) => w.length > 1 && !PERSON_WORDS.has(w));
  return who.length > 1 ? { text: who.slice(0, 2).join(' '), words: [channel, who[0], who[1]], person: true } : null;
}

export function vendorName(description: string, hint?: string | null): VendorName | null {
  if (isPersonPayment(description)) return personName(description);
  const payee = payeeOf(description);
  if (payee && !payee.words.length) return null;
  if (payee && !payee.loose) return { text: payee.words.join(' '), words: payee.words, person: payee.person, exact: true };
  if (payee) return vendorName(payee.words.join(' '), hint);
  const via = /^paypal\s+des:.*?\bid:([a-z][a-z .&'-]{2,}?)\s+indn:/i.exec(description)?.[1];
  const cleaned = cleanText(
    (via ?? description).replace(/(\S.*?)\s+des:.*$/i, '$1').replace(/([a-z]{3})(\d{5,})/gi, '$1 $2'),
  );
  if (NOT_A_NAME.test(cleaned)) return null;
  const words = vendorWords(hint || cleaned).filter((w, i, all) => all.indexOf(w) === i);
  if (!words.length || words.join('').length < 3) return null;
  return { text: words.slice(0, 3).join(' '), words, person: false };
}

const samePerson = (a: string[], b: string[]) => {
  if (a[0] !== b[0] || a[1] !== b[1]) return false;
  const [short, long] = a[2].length <= b[2].length ? [a[2], b[2]] : [b[2], a[2]];
  return short === long || (short.length >= 7 && long.length - short.length === 1 && long.startsWith(short));
};
const alike = (a: string, b: string) => a === b || (Math.min(a.length, b.length) >= 4 && (a.startsWith(b) || b.startsWith(a)));

export function sameVendor(a: VendorName, b: VendorName): boolean {
  if (a.exact || b.exact) return a.words.join(' ') === b.words.join(' ') && (a.exact === b.exact || !(a.person || b.person));
  if (a.person || b.person) return a.person && b.person && samePerson(a.words, b.words);
  const x = a.words.join('');
  const y = b.words.join('');
  if (x === y) return true;
  const short = Math.min(x.length, y.length);
  if ((x.startsWith(y) || y.startsWith(x)) && (short >= 10 || (short >= 6 && Math.abs(x.length - y.length) <= 3))) return true;
  const [first, second, third] = [0, 1, 2].map((i) => [a.words[i], b.words[i]] as const);
  const near = first[0] === first[1] || (Math.min(first[0].length, first[1].length) >= 6 && alike(first[0], first[1]));
  if (!near) return false;
  if (first[0] === first[1] && BRANDS.has(first[0])) return true;
  const shared = SHARED.has(first[0]) || SHARED.has(first[1]);
  if (!second[0] || !second[1]) return !shared && Math.min(first[0].length, first[1].length) >= 5;
  if (!alike(second[0], second[1])) return false;
  const weak = shared || PLACE_WORD.has(second[0]);
  return !weak || !third[0] || !third[1] || alike(third[0], third[1]);
}
