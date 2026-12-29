import { Logger } from '@nestjs/common';

export type PayoutLine = { id: string; date: Date; cents: number };
export type PayoutSplit = { gross: number; fees: number };
type Payout = { id: string; amount: number; arrival_date: number; status: string; automatic: boolean };
type Entry = { amount: number; fee: number; type: string };

export const payoutsAreIncome = (env: NodeJS.ProcessEnv = process.env) => env.BOOKS_PAYOUTS_ARE_INCOME === 'yes';

const DAY = 86_400;
const WINDOW = 5 * DAY;
const logger = new Logger('StripePayouts');

async function pages<T extends { id?: string }>(path: string, params: Record<string, string>, key: string): Promise<T[]> {
  const out: T[] = [];
  let after = '';
  for (let page = 0; page < 20; page++) {
    const query = new URLSearchParams({ ...params, limit: '100', ...(after && { starting_after: after }) });
    const res = await fetch(`https://api.stripe.com/v1/${path}?${query}`, {
      headers: { Authorization: `Bearer ${key}`, 'Stripe-Version': '2024-06-20' },
      signal: AbortSignal.timeout(20_000),
    });
    if (!res.ok) throw new Error(`Stripe answered ${res.status} for ${path}`);
    const body = (await res.json()) as { data: T[]; has_more: boolean };
    out.push(...body.data);
    after = body.data[body.data.length - 1]?.id ?? '';
    if (!body.has_more || !after) break;
  }
  return out;
}

export function pairPayouts(lines: PayoutLine[], payouts: Payout[]): Map<string, Payout> {
  const pairs = lines
    .flatMap((line) =>
      payouts
        .filter((p) => p.status === 'paid' && p.automatic && p.amount === line.cents)
        .map((p) => ({ line, p, gap: Math.abs(p.arrival_date - line.date.getTime() / 1000) })),
    )
    .filter((x) => x.gap <= WINDOW)
    .sort((a, b) => a.gap - b.gap);
  const found = new Map<string, Payout>();
  const used = new Set<string>();
  for (const { line, p } of pairs) {
    if (found.has(line.id) || used.has(p.id)) continue;
    found.set(line.id, p);
    used.add(p.id);
  }
  return found;
}

export function splitOf(cents: number, entries: Entry[]): PayoutSplit | null {
  const parts = entries.filter((e) => e.type !== 'payout');
  const gross = parts.reduce((sum, e) => sum + e.amount, 0);
  const fees = parts.reduce((sum, e) => sum + e.fee, 0);
  return parts.length && fees >= 0 && gross - fees === cents ? { gross, fees } : null;
}

export async function payoutSplits(lines: PayoutLine[], key = process.env.BOOKS_STRIPE_PAYOUTS_KEY || ''): Promise<Map<string, PayoutSplit>> {
  const splits = new Map<string, PayoutSplit>();
  if (!key || !lines.length) return splits;
  try {
    const times = lines.map((l) => l.date.getTime() / 1000);
    const payouts = await pages<Payout>(
      'payouts',
      { 'arrival_date[gte]': String(Math.floor(Math.min(...times) - WINDOW)), 'arrival_date[lte]': String(Math.ceil(Math.max(...times) + WINDOW)) },
      key,
    );
    const cents = new Map(lines.map((l) => [l.id, l.cents]));
    for (const [id, payout] of pairPayouts(lines, payouts)) {
      const split = splitOf(cents.get(id)!, await pages<Entry & { id: string }>('balance_transactions', { payout: payout.id }, key));
      if (split) splits.set(id, split);
    }
  } catch (e) {
    logger.warn(`Payout fees are not known: ${(e as Error).message}`);
  }
  return splits;
}
