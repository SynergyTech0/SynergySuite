import { createHash } from 'node:crypto';

export type FilingState = 'draft' | 'ready' | 'approved' | 'sent' | 'accepted' | 'rejected';

export type FilingSystem = 'test' | 'production';

export interface FilingRecord {
  state: FilingState;
  system: FilingSystem;
  contentHash: string;
  gaps: string[];
  approval: { userId: string; name: string; at: string; contentHash: string } | null;
  receipt: string | null;
}

export class FilingError extends Error {}

export function contentHash(content: unknown): string {
  const stable = (v: unknown): unknown =>
    Array.isArray(v)
      ? v.map(stable)
      : v && typeof v === 'object'
        ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, stable((v as Record<string, unknown>)[k])]))
        : v;
  return createHash('sha256').update(JSON.stringify(stable(content))).digest('hex');
}

export function prepare(content: unknown, gaps: string[], system: FilingSystem): FilingRecord {
  return { state: gaps.length ? 'draft' : 'ready', system, contentHash: contentHash(content), gaps, approval: null, receipt: null };
}

export function approve(filing: FilingRecord, person: { userId: string; name: string; role: string }, seenHash: string, now = new Date()): FilingRecord {
  if (person.role !== 'ADMIN') throw new FilingError('Only an admin can approve a filing.');
  if (filing.state !== 'ready') throw new FilingError(filing.gaps.length ? `Not ready: ${filing.gaps.join(' ')}` : 'This filing is not waiting for approval.');
  if (seenHash !== filing.contentHash) throw new FilingError('The numbers changed since you opened this. Look at it again before you approve.');
  if (!person.name.trim()) throw new FilingError('Type your name to approve.');
  return { ...filing, state: 'approved', approval: { userId: person.userId, name: person.name.trim(), at: now.toISOString(), contentHash: filing.contentHash } };
}

export function assertCanSend(filing: FilingRecord, content: unknown, settings: { productionEnabled: boolean }): void {
  if (filing.state !== 'approved' || !filing.approval) throw new FilingError('Nobody has approved this filing.');
  if (contentHash(content) !== filing.approval.contentHash) throw new FilingError('The numbers changed after approval. Approve it again.');
  if (filing.system === 'production' && !settings.productionEnabled) throw new FilingError('Real filing is turned off for this server.');
}

export function markSent(filing: FilingRecord, receipt: string): FilingRecord {
  if (filing.state !== 'approved') throw new FilingError('Only an approved filing can be sent.');
  if (!receipt.trim()) throw new FilingError('A filing counts as sent only with the agency’s receipt number.');
  return { ...filing, state: 'sent', receipt: receipt.trim() };
}

export function markAnswered(filing: FilingRecord, accepted: boolean): FilingRecord {
  if (filing.state !== 'sent') throw new FilingError('This filing has not been sent.');
  return { ...filing, state: accepted ? 'accepted' : 'rejected' };
}
