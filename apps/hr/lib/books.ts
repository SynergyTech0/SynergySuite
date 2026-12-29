import { timingSafeEqual } from "node:crypto";
import { UserError } from "./util";

export function svcAuthorized(header: string | null, token = process.env.BOOKS_SVC_TOKEN || ""): boolean {
  if (!token || !header?.startsWith("Bearer ")) return false;
  const a = Buffer.from(header.slice(7));
  const b = Buffer.from(token);
  return a.length === b.length && timingSafeEqual(a, b);
}

export async function fromBooks<T>(path: string, email: string, opts: { fetch?: typeof fetch; env?: NodeJS.ProcessEnv } = {}): Promise<T | null> {
  const env = opts.env ?? process.env;
  if (!env.BOOKS_SVC_TOKEN) return null;
  const base = (env.BOOKS_INTERNAL_URL || (env.NODE_ENV === "production" ? "http://books:3055" : "http://localhost:3055")).replace(/\/$/, "");
  const res = await (opts.fetch ?? fetch)(`${base}/api/svc/payroll/${path}?email=${encodeURIComponent(email)}`, {
    headers: { Authorization: `Bearer ${env.BOOKS_SVC_TOKEN}` },
    signal: AbortSignal.timeout(8_000),
  }).catch(() => null);
  if (res?.status === 404) throw new UserError("Not found", 404);
  if (!res?.ok) throw new UserError("Books isn't answering right now", 502);
  return (await res.json()) as T;
}
