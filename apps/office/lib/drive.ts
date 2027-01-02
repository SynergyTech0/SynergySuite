import { randomBytes } from "node:crypto";
import { q } from "@/lib/db";
import { atLeast, docAccess } from "@/lib/access";
import type { Identity } from "@/lib/identity";

export type Kind = "doc" | "sheet" | "slide";
const KIND_OF: Record<string, Kind> = { docx: "doc", xlsx: "sheet", xlsm: "sheet", pptx: "slide" };
export const MAX_BYTES = 200 * 1024 * 1024;

export class DriveError extends Error {
  constructor(message: string, public status = 400, public data: Record<string, unknown> = {}) {
    super(message);
  }
}

export const kindOf = (name: string): Kind | null => KIND_OF[/\.([a-z0-9]+)$/i.exec(name)?.[1].toLowerCase() ?? ""] ?? null;

type Env = NodeJS.ProcessEnv;
export function driveUrl(env: Env = process.env): string {
  return (env.DRIVE_INTERNAL_URL || (env.NODE_ENV === "production" ? "http://drive:3180" : "http://localhost:3180")).replace(/\/+$/, "");
}

export function driveHeaders(me: Pick<Identity, "email" | "name">, env: Env = process.env): Record<string, string> {
  const h: Record<string, string> = { "x-auth-request-email": me.email, "x-auth-request-preferred-username": me.name, "x-auth-request-user": me.email };
  if (env.PROXY_SHARED_SECRET) h["x-proxy-auth-secret"] = env.PROXY_SHARED_SECRET;
  return h;
}

async function call(me: Identity, path: string, init: RequestInit = {}): Promise<Response> {
  let res: Response;
  try {
    res = await fetch(`${driveUrl()}${path}`, { ...init, headers: { ...driveHeaders(me), ...(init.headers as Record<string, string>) }, redirect: "manual", signal: AbortSignal.timeout(120_000) });
  } catch {
    throw new DriveError("Couldn't reach Drive. Try again in a moment.", 502);
  }
  if (res.ok) return res;
  const data = (await res.json().catch(() => ({}))) as { error?: string };
  if (res.status === 404) throw new DriveError("That file isn't in your Drive, or isn't shared with you", 404);
  throw new DriveError(data.error || `Drive answered ${res.status}`, [403, 409, 413].includes(res.status) ? res.status : 502, data);
}

export type DriveFile = { id: string; name: string; kind: string; size: number; version: number; role: string };
const fileInfo = async (me: Identity, id: string) => (await (await call(me, `/api/items/${encodeURIComponent(id)}`)).json()) as DriveFile;

type Link = { doc_id: string; drive_id: string; name: string; version: number; ready: boolean };

export async function openFile(me: Identity, driveId: unknown, newLabel: () => Promise<string | null>): Promise<{ id: string; kind: Kind; name: string; load: boolean }> {
  if (typeof driveId !== "string" || !/^[0-9a-f-]{36}$/i.test(driveId)) throw new DriveError("No file was picked", 404);
  const file = await fileInfo(me, driveId);
  const kind = file.kind === "file" ? kindOf(file.name) : null;
  if (!kind) throw new DriveError("Office opens Word (.docx), Excel (.xlsx) and PowerPoint (.pptx) files");
  if (file.size > MAX_BYTES) throw new DriveError("That file is too big to open in Office", 413);
  const [had] = await q<Link>(
    `SELECT f.* FROM drive_files f JOIN documents d ON d.id = f.doc_id AND d.owner_email = f.email
     WHERE f.org = $1 AND f.email = $2 AND f.drive_id = $3 AND d.kind = $4 ORDER BY f.created_ms DESC LIMIT 1`,
    [me.org, me.email, file.id, kind],
  );
  if (had && had.version === file.version) return { id: had.doc_id, kind, name: file.name, load: !had.ready };
  const id = randomBytes(9).toString("base64url");
  await q(
    `INSERT INTO documents (id, org, owner_email, kind, title, scope, label_id) VALUES ($1, $2, $3, $4, $5, 'private', $6)`,
    [id, me.org, me.email, kind, file.name.replace(/\.[^.]+$/, "").slice(0, 200) || file.name, await newLabel()],
  );
  await q(`INSERT INTO drive_files (doc_id, org, email, drive_id, name, version, created_ms) VALUES ($1, $2, $3, $4, $5, $6, $7)`, [id, me.org, me.email, file.id, file.name, file.version, Date.now()]);
  return { id, kind, name: file.name, load: true };
}

async function linkFor(me: Identity, docId: string, edit: boolean): Promise<Link | null> {
  const a = await docAccess(docId, me);
  if (!a || (edit && !atLeast(a.role, "editor"))) throw new DriveError("Not found", 404);
  return (await q<Link>(`SELECT * FROM drive_files WHERE doc_id = $1 AND org = $2`, [docId, me.org]))[0] ?? null;
}

export async function status(me: Identity, docId: string) {
  const link = await linkFor(me, docId, false);
  if (!link) return { linked: false as const };
  try {
    const file = await fileInfo(me, link.drive_id);
    return { linked: true as const, driveId: link.drive_id, name: file.name, ready: link.ready, canSave: file.role === "editor" || file.role === "owner", changed: file.version !== link.version };
  } catch (e) {
    if (e instanceof DriveError && e.status === 404) return { linked: false as const };
    throw e;
  }
}

export async function loaded(me: Identity, docId: string): Promise<void> {
  if (await linkFor(me, docId, true)) await q(`UPDATE drive_files SET ready = true WHERE doc_id = $1`, [docId]);
}

export async function readFile(me: Identity, docId: string): Promise<Response> {
  const link = await linkFor(me, docId, true);
  if (!link) throw new DriveError("Not found", 404);
  const res = await call(me, `/api/items/${link.drive_id}/content?v=${link.version}`);
  return new Response(res.body, { headers: { "content-type": "application/octet-stream", "cache-control": "no-store" } });
}

export async function saveFile(me: Identity, docId: string, bytes: Uint8Array, overwrite: boolean): Promise<{ version: number }> {
  const link = await linkFor(me, docId, true);
  if (!link) throw new DriveError("Not found", 404);
  if (!link.ready) throw new DriveError("This file hasn't finished opening, so it wasn't saved", 409);
  if (bytes[0] !== 0x50 || bytes[1] !== 0x4b) throw new DriveError("That isn't an Office file");
  const res = await call(me, `/api/items/${link.drive_id}/content${overwrite ? "" : `?base=${link.version}`}`, {
    method: "PUT",
    body: bytes as BodyInit,
    headers: { "content-type": "application/octet-stream" },
  });
  const { version } = (await res.json()) as { version: number };
  await q(`UPDATE drive_files SET version = $2 WHERE doc_id = $1`, [docId, version]);
  return { version };
}

export async function answer(run: () => Promise<unknown>): Promise<Response> {
  try {
    const out = await run();
    return out instanceof Response ? out : Response.json(out ?? { ok: true });
  } catch (e) {
    if (e instanceof DriveError) return Response.json({ ...e.data, error: e.message }, { status: e.status });
    console.error("[office] drive", e);
    return Response.json({ error: "Something went wrong" }, { status: 500 });
  }
}
