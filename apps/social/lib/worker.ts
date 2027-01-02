import { randomUUID } from "node:crypto";
import { freshToken } from "./accounts";
import { tidyAis } from "./ai-apps";
import { q } from "./db";
import { ADAPTERS } from "./platforms";
import { Busy, NeedsLogin, Rejected, Unsure, VideoFailed } from "./platforms/http";
import type { Job } from "./platforms/types";
import type { Platform } from "./rules";
import { mediaLink } from "./secret";
import { fileOf, prepareVideo, removeFiles } from "./store";
import { UserError } from "./util";

type Row = { id: string; platform: Platform; account_id: string; title: string; caption: string; options: string; state: string; step_ref: string | null; remote_id: string | null; tries: number; ad: boolean; media_id: string; seconds: number; bytes: number };
type Change = { state?: string; step_ref?: string | null; remote_id?: string | null; remote_url?: string | null; note?: string | null; tries?: number; wait?: number; posted?: boolean };

const ACTIVE = "('scheduled','preparing','sending','checking')";
const MAX_TRIES = 6;
const MAX_CHECKS = 200;

async function claim(lease: string): Promise<Row | undefined> {
  const [got] = await q<{ id: string }>(
    `UPDATE targets SET lease = $1, lease_until = now() + interval '5 minutes' WHERE id = (
       SELECT id FROM targets WHERE state IN ${ACTIVE} AND next_at <= now() AND (lease_until IS NULL OR lease_until < now()) ORDER BY next_at LIMIT 1 FOR UPDATE SKIP LOCKED) RETURNING id`, [lease]);
  if (!got) return undefined;
  const [row] = await q<Row>(
    `SELECT t.id, t.platform, t.account_id, t.title, t.caption, t.options, t.state, t.step_ref, t.remote_id, t.tries, p.ad, p.media_id, m.seconds, m.bytes::float8 AS bytes
     FROM targets t JOIN posts p ON p.id = t.post_id JOIN media m ON m.id = p.media_id WHERE t.id = $1`, [got.id]);
  return row;
}

class LostLease extends Error {}

async function save(row: Row, lease: string, c: Change, done = true): Promise<void> {
  const rows = await q(
    `UPDATE targets SET state = $3, step_ref = $4, remote_id = $5, remote_url = COALESCE($6, remote_url), note = $7, tries = $8,
       next_at = now() + $9::float8 * interval '1 second', posted_at = CASE WHEN $10::boolean THEN COALESCE(posted_at, now()) ELSE posted_at END,
       lease = CASE WHEN $11::boolean THEN NULL ELSE lease END, lease_until = CASE WHEN $11::boolean THEN NULL ELSE lease_until END
     WHERE id = $1 AND lease = $2 RETURNING id`,
    [row.id, lease, c.state ?? row.state, c.step_ref === undefined ? row.step_ref : c.step_ref, c.remote_id === undefined ? row.remote_id : c.remote_id, c.remote_url ?? null, c.note ?? null, c.tries ?? 0, c.wait ?? 0, c.posted === true, done]);
  if (!rows.length) throw new LostLease();
  Object.assign(row, { state: c.state ?? row.state, step_ref: c.step_ref === undefined ? row.step_ref : c.step_ref, remote_id: c.remote_id === undefined ? row.remote_id : c.remote_id, tries: c.tries ?? 0 });
}

const UNSURE = "We can't tell if this went up. Look at your account, then choose below.";
const soon = (tries: number) => Math.min(600, 15 * 2 ** Math.min(tries, 6));

async function step(row: Row, lease: string): Promise<void> {
  const a = ADAPTERS[row.platform];
  const account = await freshToken(row.account_id);
  const job: Job = {
    token: account.token, externalId: account.externalId, handle: account.handle, title: row.title, caption: row.caption, ad: row.ad, options: JSON.parse(row.options),
    media: { file: fileOf(row.media_id, "mp4"), bytes: row.bytes, seconds: row.seconds, url: mediaLink(row.media_id) },
  };
  if (row.state === "scheduled") {
    const ref = a.prepare ? await a.prepare(job) : "-";
    await save(row, lease, { state: "preparing", step_ref: ref }, false);
  }
  if (row.state === "preparing") {
    if (a.prepared && !(await a.prepared(job, row.step_ref!))) {
      if (row.tries > MAX_CHECKS) throw new VideoFailed("The platform never finished preparing the video");
      return save(row, lease, { tries: row.tries + 1, wait: soon(row.tries) });
    }
    await save(row, lease, { state: "sending" }, false);
    const id = await a.publish(job, row.step_ref!);
    await save(row, lease, { state: "checking", remote_id: id, tries: 0, wait: 5 });
    return;
  }
  if (row.state === "sending") {
    const found = a.recover ? await a.recover(job, row.step_ref!) : "unsure";
    if (found === "unsure") return save(row, lease, { state: "unsure", note: UNSURE });
    if (found === "again") return save(row, lease, { state: "scheduled", step_ref: null, tries: row.tries + 1, wait: soon(row.tries) });
    return save(row, lease, { state: "checking", remote_id: found.posted, wait: 5 });
  }
  if (row.state === "checking") {
    const seen = await a.check(job, row.remote_id!);
    if (seen.state === "inbox") return save(row, lease, { state: "inbox", note: "It's in your TikTok inbox. Open TikTok to finish and post it." });
    if (seen.state === "live") return save(row, lease, { state: "posted", posted: true, remote_id: seen.id ?? row.remote_id, remote_url: seen.url, note: seen.note });
    if (row.tries > MAX_CHECKS) return save(row, lease, { state: "unsure", note: UNSURE });
    return save(row, lease, { tries: row.tries + 1, wait: soon(row.tries), note: "Waiting for the platform to finish" });
  }
}

async function trouble(row: Row, lease: string, e: Error, resumed: boolean): Promise<void> {
  if (e instanceof LostLease) return;
  const note = e instanceof Busy || e instanceof Rejected || e instanceof Unsure || e instanceof VideoFailed || e instanceof UserError ? e.message : "Something went wrong on our side";
  if (note !== e.message) console.error("[social] post:", e.stack || e.message);
  const wait = Math.max(soon(row.tries), e instanceof Busy ? e.seconds : 0);
  const again = { tries: row.tries + 1, wait, note };
  if (row.state === "checking") {
    if (e instanceof VideoFailed) return save(row, lease, { state: "failed", note });
    if (row.tries > MAX_CHECKS) return save(row, lease, { state: "unsure", note: UNSURE });
    return save(row, lease, { ...again, wait: e instanceof NeedsLogin ? 3600 : wait });
  }
  if (row.state === "sending") {
    if (!resumed && e instanceof Rejected) return save(row, lease, { state: "failed", note });
    if (!resumed && e instanceof Busy) return save(row, lease, row.tries < MAX_TRIES ? { ...again, state: "preparing" } : { state: "failed", note });
    if (row.tries < MAX_TRIES && !(e instanceof Rejected)) return save(row, lease, { ...again, wait: resumed ? wait : 20, note: "Checking whether it went up" });
    return save(row, lease, { state: "unsure", note: UNSURE });
  }
  if (e instanceof Rejected || e instanceof VideoFailed || row.tries >= MAX_TRIES) return save(row, lease, { state: "failed", note });
  return save(row, lease, { ...again, state: "scheduled", step_ref: null });
}

export async function postNext(): Promise<boolean> {
  const lease = randomUUID();
  const row = await claim(lease);
  if (!row) return false;
  const resumed = row.state === "sending";
  const beat = setInterval(() => void q("UPDATE targets SET lease_until = now() + interval '5 minutes' WHERE id = $1 AND lease = $2", [row.id, lease]).catch(() => undefined), 60_000);
  try {
    await step(row, lease);
  } catch (e) {
    await trouble(row, lease, e as Error, resumed).catch((x) => {
      if (!(x instanceof LostLease)) console.error("[social] post:", x.message);
    });
  } finally {
    clearInterval(beat);
  }
  return true;
}

export async function prepareNext(): Promise<boolean> {
  const [m] = await q<{ id: string }>("SELECT id FROM media WHERE state = 'processing' ORDER BY created_at LIMIT 1");
  if (!m) return false;
  try {
    const v = await prepareVideo(m.id);
    await q("UPDATE media SET state = 'ready', seconds = $2, width = $3, height = $4, bytes = $5, error = NULL WHERE id = $1", [m.id, v.seconds, v.width, v.height, v.bytes]);
  } catch (e) {
    console.error("[social] video:", (e as Error).message);
    await removeFiles(m.id);
    await q("UPDATE media SET state = 'failed', error = $2 WHERE id = $1", [m.id, e instanceof UserError ? e.message : "We couldn't read that video. Try an MP4 or MOV."]);
  }
  return true;
}

export async function measure(targetId?: string): Promise<number> {
  const rows = await q<{ id: string; platform: Platform; account_id: string; remote_id: string }>(
    `SELECT t.id, t.platform, t.account_id, t.remote_id FROM targets t JOIN accounts a ON a.id = t.account_id
     WHERE t.state = 'posted' AND t.remote_id IS NOT NULL AND a.connected AND ($1::uuid IS NULL OR t.id = $1)
       AND ($1::uuid IS NOT NULL OR (t.posted_at > now() - interval '60 days' AND (t.measured_at IS NULL OR t.measured_at < now() - CASE WHEN t.platform = 'x' OR t.posted_at < now() - interval '7 days' THEN interval '24 hours' ELSE interval '3 hours' END)))
     ORDER BY t.measured_at NULLS FIRST LIMIT 25`, [targetId ?? null]);
  let n = 0;
  for (const r of rows) {
    await q("UPDATE targets SET measured_at = now() WHERE id = $1", [r.id]);
    try {
      const a = await freshToken(r.account_id);
      const c = await ADAPTERS[r.platform].counts({ token: a.token, externalId: a.externalId, handle: a.handle } as Job, r.remote_id);
      if ([c.views, c.likes, c.comments, c.shares].every((v) => v == null)) continue;
      await q(
        `INSERT INTO metrics (target_id, day, views, likes, comments, shares) VALUES ($1, current_date, $2, $3, $4, $5)
         ON CONFLICT (target_id, day) DO UPDATE SET views = COALESCE(EXCLUDED.views, metrics.views), likes = COALESCE(EXCLUDED.likes, metrics.likes), comments = COALESCE(EXCLUDED.comments, metrics.comments), shares = COALESCE(EXCLUDED.shares, metrics.shares)`,
        [r.id, c.views ?? null, c.likes ?? null, c.comments ?? null, c.shares ?? null]);
      n++;
    } catch (e) {
      if (e instanceof NeedsLogin) await q("UPDATE accounts SET error = $2 WHERE id = $1", [r.account_id, e.message]);
      console.error("[social] results:", r.platform, (e as Error).message);
    }
  }
  return n;
}

export async function sweep(): Promise<void> {
  const old = await q<{ id: string }>(
    `SELECT m.id FROM media m WHERE NOT m.gone AND m.created_at < now() - interval '7 days'
       AND NOT EXISTS (SELECT 1 FROM posts p JOIN targets t ON t.post_id = p.id WHERE p.media_id = m.id AND (t.state IN ('scheduled','preparing','sending','checking') OR (t.state IN ('failed','unsure','draft') AND p.created_at > now() - interval '30 days') OR t.posted_at > now() - interval '7 days'))
       AND NOT EXISTS (SELECT 1 FROM posts p WHERE p.media_id = m.id AND p.state = 'draft' AND p.created_at > now() - interval '30 days') LIMIT 100`);
  for (const m of old) {
    await q("UPDATE media SET gone = true, state = CASE WHEN state = 'ready' THEN 'ready' ELSE 'failed' END WHERE id = $1", [m.id]);
    await removeFiles(m.id, ["source", "mp4"]);
  }
  await q("DELETE FROM oauth_states WHERE expires_at < now()");
  await q("UPDATE media SET state = 'failed', error = 'The video never finished arriving. Add it again.' WHERE state = 'uploading' AND created_at < now() - interval '2 hours'");
  await tidyAis();
}

let posting = 0;
let preparing = false;
let measuring = false;

export function tick(): void {
  const failed = (e: Error) => console.error("[social] worker:", e.message);
  while (posting < 3) {
    posting++;
    void (async () => { while (await postNext()); })().catch(failed).finally(() => posting--);
  }
  if (!preparing) {
    preparing = true;
    void (async () => { while (await prepareNext()); })().catch(failed).finally(() => (preparing = false));
  }
}

export function tickResults(): void {
  if (measuring) return;
  measuring = true;
  void measure().catch((e) => console.error("[social] results:", e.message)).finally(() => (measuring = false));
}
