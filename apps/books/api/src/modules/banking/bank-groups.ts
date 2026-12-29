import { holdReason, isPayout, processorOf, type Direction } from './bank-text';
import { sameVendor, vendorName, type VendorName } from './vendor-name';

export const GROUP_AFTER = 3;
export const PICKS_KEPT = 10;

export type Pick = { description: string; direction: Direction; accountId: string | null; hint?: string | null };
export type GroupLine = Pick & { id: string; why?: string; inLedger?: boolean; recorded?: boolean };
export type AsideReason = 'personal' | 'health' | 'returned' | 'ledger' | 'payout-recorded';
export type LineGroup = {
  key: string;
  name: string;
  direction: Direction;
  accountId: string;
  picks: number;
  lines: string[];
  aside: { id: string; why: AsideReason }[];
};
export type MixedGroup = { key: string; name: string; direction: Direction; choices: { accountId: string | null; count: number }[]; lines: string[] };

export function groupAfter(settings: unknown): number {
  const after = Number((settings as { bankGroupAfter?: unknown } | null)?.bankGroupAfter);
  return Number.isInteger(after) && after >= 2 && after <= 20 ? after : GROUP_AFTER;
}

function nameOf(line: Pick): VendorName | null {
  const processor = processorOf(line.description);
  if (processor) return { text: `${processor} ${line.direction === 'CREDIT' ? 'DEPOSITS' : 'WITHDRAWALS'}`, words: [processor, 'PAYOUT'], person: false };
  return vendorName(line.description, line.hint);
}

const KEPT_UP = new Set('AWS ATT UPS USPS IBM CVS DMV NC USA AI IT HP BP GMC KFC IHOP'.split(' '));
const label = (text: string) =>
  text
    .split(' ')
    .map((w) => (KEPT_UP.has(w) ? w : w[0] + w.slice(1).toLowerCase()))
    .join(' ');

function reasonAside(line: GroupLine, name: string, ownerMoney: boolean): AsideReason | null {
  if (line.inLedger) return 'ledger';
  if (line.recorded && isPayout(line.description, line.direction)) return 'payout-recorded';
  const why = holdReason(line.description, line.direction);
  if (why === 'returned' || why === 'health') return why;
  if ((why === 'personal' || holdReason(name, line.direction) === 'personal' || line.why === 'personal') && !ownerMoney) return 'personal';
  return null;
}

export function groupLines(picks: Pick[], lines: GroupLine[], after: number, ownerAccounts: Set<string> = new Set()): { groups: LineGroup[]; mixed: MixedGroup[] } {
  const leaders: { name: VendorName; direction: Direction; short: string }[] = [];
  const named: { name: VendorName; direction: Direction; accountId: string | null; leader: number }[] = [];
  for (const pick of picks) {
    const name = nameOf(pick);
    if (!name) continue;
    let leader = leaders.findIndex((l) => l.direction === pick.direction && sameVendor(l.name, name));
    if (leader < 0) leader = leaders.push({ name, direction: pick.direction, short: name.text }) - 1;
    else if (name.text.length < leaders[leader].short.length) leaders[leader].short = name.text;
    named.push({ name, direction: pick.direction, accountId: pick.accountId, leader });
  }

  const groups = new Map<string, LineGroup>();
  const mixed = new Map<string, MixedGroup>();
  for (const line of lines) {
    const name = nameOf(line);
    if (!name) continue;
    const same = named.filter((p) => p.direction === line.direction && sameVendor(p.name, name)).slice(0, PICKS_KEPT);
    if (same.length < after) continue;
    const votes = new Map<number, number>();
    for (const p of same) votes.set(p.leader, (votes.get(p.leader) ?? 0) + 1);
    const leader = [...votes].sort((a, b) => b[1] - a[1] || a[0] - b[0])[0][0];
    const choices = new Map<string | null, number>();
    for (const p of same) choices.set(p.accountId, (choices.get(p.accountId) ?? 0) + 1);
    const about = { name: label(leaders[leader].short), direction: line.direction };
    if (choices.size > 1) {
      const key = `mixed:${line.direction}:${leader}`;
      const at = mixed.get(key) ?? { key, ...about, choices: [...choices].map(([accountId, count]) => ({ accountId, count })).sort((a, b) => b.count - a.count), lines: [] };
      at.lines.push(line.id);
      mixed.set(key, at);
      continue;
    }
    const accountId = same[0].accountId;
    if (!accountId) continue;
    const key = `${line.direction}:${accountId}:${leaders[leader].name.text}`;
    const at = groups.get(key) ?? { key, ...about, accountId, picks: 0, lines: [], aside: [] };
    at.picks = Math.max(at.picks, same.length);
    const why = reasonAside(line, name.text, ownerAccounts.has(accountId));
    if (why) at.aside.push({ id: line.id, why });
    else at.lines.push(line.id);
    groups.set(key, at);
  }
  const size = (g: LineGroup) => g.lines.length * 1000 + g.aside.length;
  return { groups: [...groups.values()].sort((a, b) => size(b) - size(a)), mixed: [...mixed.values()] };
}
