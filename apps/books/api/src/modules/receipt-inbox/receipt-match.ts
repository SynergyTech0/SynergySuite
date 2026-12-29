export type ReceiptKind = 'RECEIPT' | 'INVOICE' | 'REFUND';

export type MatchReceipt = {
  id: string;
  kind: ReceiptKind;
  vendor: string | null;
  docNumber: string | null;
  paidWith?: string | null;
  cents: number | null;
  date: Date;
};

export type MatchLine = {
  id: string;
  description: string;
  direction: 'CREDIT' | 'DEBIT';
  cents: number;
  date: Date;
};

export type ReceiptMatch = {
  receiptId: string;
  lineId: string;
  sure: 'high' | 'medium';
  days: number;
  why: 'number' | 'vendor' | 'card' | 'amount';
};

const DAY = 86_400_000;
const GENERIC = new Set(
  'the and inc llc ltd corp company limited pbc online payment payments card cash app venmo zelle paypal google play pay apple store stores shop market services service customer team billing account own transfer from for with com www http receipt invoice order debit credit visa'.split(' '),
);

const letters = (s: string) => s.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]/g, '');

export function boughtOn(description: string, posted: Date): Date {
  const found = /\b(?:checkcard|purchase|pmnt sent|pmnt rcvd|reversal)\s+(\d{2})(\d{2})\b/i.exec(description);
  if (!found) return posted;
  const [month, day] = [Number(found[1]), Number(found[2])];
  if (month < 1 || month > 12 || day < 1 || day > 31) return posted;
  for (const year of [posted.getUTCFullYear(), posted.getUTCFullYear() - 1]) {
    const date = new Date(Date.UTC(year, month - 1, day));
    const gap = (posted.getTime() - date.getTime()) / DAY;
    if (date.getUTCMonth() === month - 1 && gap >= -1 && gap <= 20) return date;
  }
  return posted;
}

export function sameVendor(vendor: string | null, description: string): boolean {
  if (!vendor) return false;
  const text = letters(description);
  return vendor
    .split(/[^\p{L}\p{N}']+/u)
    .map(letters)
    .filter((w) => w.length >= 3 && !/^\d+$/.test(w) && !GENERIC.has(w))
    .some((w) => (w.length > 3 ? text.includes(w.slice(0, 6)) : new RegExp(`\\b${w}\\b`, 'i').test(description)));
}

export function sameNumber(docNumber: string | null, description: string): boolean {
  const digits = (docNumber ?? '').replace(/\D/g, '');
  if (digits.length < 6) return false;
  return [...description.matchAll(/#\s*[xX*]*(\d{4,})/g)].some((m) => digits.includes(m[1]));
}

const WALLET = /\b(?:cash ?app|venmo)\b/i;

export function sameCard(paidWith: string | null | undefined, description: string): boolean | null {
  if (!paidWith) return null;
  const used = /(?:ending(?: in)?|[-*x•.])\s*(\d{2,4})\b/i.exec(paidWith)?.[1];
  const line = /[xX*]{4,}\d*?(\d{4})\s*$/.exec(description)?.[1];
  if (used && line && !WALLET.test(description)) return line.endsWith(used);
  if (!used && WALLET.test(paidWith) && !WALLET.test(description)) return false;
  return null;
}

function score(receipt: MatchReceipt, line: MatchLine): (ReceiptMatch & { points: number }) | null {
  if (receipt.cents === null || receipt.cents !== line.cents) return null;
  if ((receipt.kind === 'REFUND') !== (line.direction === 'CREDIT')) return null;
  const days = Math.round((boughtOn(line.description, line.date).getTime() - receipt.date.getTime()) / DAY);
  const latest = receipt.kind === 'RECEIPT' ? 6 : 45;
  if (days < -4 || days > latest) return null;
  const card = sameCard(receipt.paidWith, line.description);
  if (card === false) return null;
  const number = sameNumber(receipt.docNumber, line.description);
  const vendor = sameVendor(receipt.vendor, line.description);
  const near = Math.abs(days) <= 3;
  if (!number && !vendor && (receipt.kind !== 'RECEIPT' || Math.abs(days) > 1)) return null;
  const sure = number || (vendor && near) ? 'high' : 'medium';
  return {
    receiptId: receipt.id,
    lineId: line.id,
    sure,
    days,
    why: number ? 'number' : vendor ? 'vendor' : card ? 'card' : 'amount',
    points: (number ? 1000 : 0) + (vendor ? 500 : 0) + (card ? 100 : 0) - Math.abs(days) * 10 - (receipt.kind === 'INVOICE' ? 5 : 0),
  };
}

export function matchReceipts(receipts: MatchReceipt[], lines: MatchLine[]): ReceiptMatch[] {
  const byAmount = new Map<number, MatchLine[]>();
  for (const line of lines) byAmount.set(line.cents, [...(byAmount.get(line.cents) ?? []), line]);
  const pairs = receipts.flatMap((r) =>
    (r.cents === null ? [] : byAmount.get(r.cents) ?? []).map((l) => score(r, l)).filter((p) => p !== null),
  );
  const weak = new Map<string, number>();
  const isWeak = (p: ReceiptMatch) => p.why === 'amount' || p.why === 'card';
  for (const p of pairs) if (isWeak(p)) weak.set(p.receiptId, (weak.get(p.receiptId) ?? 0) + 1);
  pairs.sort((a, b) => b.points - a.points || a.receiptId.localeCompare(b.receiptId) || a.lineId.localeCompare(b.lineId));
  const usedReceipts = new Set<string>();
  const usedLines = new Set<string>();
  const matches: ReceiptMatch[] = [];
  for (const { points: _points, ...pair } of pairs) {
    if (usedReceipts.has(pair.receiptId) || usedLines.has(pair.lineId)) continue;
    if (isWeak(pair) && weak.get(pair.receiptId)! > 1) continue;
    usedReceipts.add(pair.receiptId);
    usedLines.add(pair.lineId);
    matches.push(pair);
  }
  return matches;
}
