import type { Direction } from './bank-text';
import { isPersonPayment, processorOf } from './bank-text';
import { sameVendor, vendorName } from './vendor-name';

export const MAX_PARTS = 20;

export type SplitPart = { accountId: string; cents: number; note?: string };
export type OfficeShare = { officeSqFt: number; homeSqFt: number };
export type LineSplit = { parts: SplitPart[]; homeOffice?: OfficeShare };
export type HomeBill = { name: string; accountId: string };
export type HomeOffice = OfficeShare & { ownerAccountId: string; bills: HomeBill[] };

const fields = (value: unknown): Record<string, unknown> => (value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {});
const isShare = (v: Record<string, unknown>) => {
  const office = v.officeSqFt;
  const home = v.homeSqFt;
  return typeof office === 'number' && typeof home === 'number' && office > 0 && home > office;
};

export const totalCents = (parts: { cents: number }[]) => parts.reduce((sum, p) => sum + p.cents, 0);

export function readSplit(metadata: unknown): LineSplit | null {
  const split = fields(fields(metadata).split);
  if (!Array.isArray(split.parts) || split.parts.length < 2) return null;
  const parts = split.parts as SplitPart[];
  if (parts.some((p) => typeof p?.accountId !== 'string' || !Number.isInteger(p.cents) || p.cents <= 0)) return null;
  const share = fields(split.homeOffice);
  return { parts, ...(isShare(share) && { homeOffice: share as OfficeShare }) };
}

const splitKey = (split: LineSplit | null) =>
  split ? [split.homeOffice?.officeSqFt, split.homeOffice?.homeSqFt, ...split.parts.flatMap((p) => [p.accountId, p.cents, p.note])].join('|') : '';
export const sameSplit = (a: LineSplit | null, b: LineSplit | null) => splitKey(a) === splitKey(b);

export function withSplit(metadata: unknown, split: LineSplit | null): Record<string, unknown> {
  const { split: _old, ...rest } = fields(metadata);
  return split ? { ...rest, split } : rest;
}

export function readHomeOffice(settings: unknown): HomeOffice | null {
  const office = fields(fields(settings).homeOffice);
  if (!isShare(office) || typeof office.ownerAccountId !== 'string') return null;
  const bills = (Array.isArray(office.bills) ? (office.bills as HomeBill[]) : []).filter((b) => typeof b?.name === 'string' && typeof b.accountId === 'string');
  return { officeSqFt: office.officeSqFt as number, homeSqFt: office.homeSqFt as number, ownerAccountId: office.ownerAccountId, bills };
}

export function companyCents(cents: number, { officeSqFt, homeSqFt }: OfficeShare): number {
  return Math.round((cents * officeSqFt) / homeSqFt);
}

export function homeParts(cents: number, accountId: string, office: HomeOffice): SplitPart[] {
  const company = companyCents(cents, office);
  return [
    { accountId, cents: company },
    { accountId: office.ownerAccountId, cents: cents - company },
  ].filter((p) => p.cents > 0);
}

export function isHomeShare(parts: SplitPart[], office: HomeOffice | null): boolean {
  return (
    !!office &&
    parts.length === 2 &&
    parts[1].accountId === office.ownerAccountId &&
    parts[0].cents === companyCents(totalCents(parts), office)
  );
}

export function billName(description: string): string | null {
  if (isPersonPayment(description) || processorOf(description)) return null;
  const name = vendorName(description);
  return name && !name.person ? name.text : null;
}

export function homeBillFor(line: { description: string; direction: Direction }, bills: HomeBill[]): HomeBill | null {
  if (!bills.length || !billName(line.description)) return null;
  const name = vendorName(line.description)!;
  return (
    bills.find((b) => {
      const bill = vendorName(b.name);
      return !!bill && !bill.person && sameVendor(bill, name);
    }) ?? null
  );
}

export const shareText = ({ officeSqFt, homeSqFt }: OfficeShare) =>
  `${officeSqFt.toLocaleString('en-US')} of ${homeSqFt.toLocaleString('en-US')} sq ft, ${((officeSqFt / homeSqFt) * 100).toFixed(2)}%`;

export function partText(description: string, split: LineSplit, index: number): string {
  const note = split.parts[index].note ?? (split.homeOffice ? `${index === 0 ? 'company share' : 'owner share'} of a home bill, ${shareText(split.homeOffice)}` : undefined);
  return note ? `${description} (${note})` : description;
}
