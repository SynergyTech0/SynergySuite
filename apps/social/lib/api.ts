import { NextResponse } from "next/server";
import { headers } from "next/headers";
import { identify, optionsFromEnv } from "@synergy/identity";
import { UserError } from "./util";

export type Me = { email: string; name: string };
export type Params<K extends string> = { params: Promise<Record<K, string>> };

export async function currentUser(): Promise<Me | null> {
  const who = identify(await headers(), optionsFromEnv());
  return who ? { email: who.email, name: who.name } : null;
}

export function isAdmin(email: string): boolean {
  return (process.env.SOCIAL_ADMIN_EMAILS || process.env.ADMIN_EMAILS || "")
    .split(",").map((s) => s.trim().toLowerCase()).filter(Boolean).includes(email.toLowerCase());
}

export function requireAdmin(me: Me): void {
  if (!isAdmin(me.email)) throw new UserError("Only Social admins can change this", 403);
}

function sameOrigin(req: Request): boolean {
  if (req.method === "GET" || req.method === "HEAD") return true;
  const origin = req.headers.get("origin");
  if (!origin) return req.headers.get("sec-fetch-site") !== "cross-site";
  try {
    return new URL(origin).host === (req.headers.get("x-forwarded-host") || req.headers.get("host"));
  } catch {
    return false;
  }
}

function fail(err: unknown): Response {
  if (err instanceof UserError) return NextResponse.json({ error: err.message }, { status: err.status });
  if ((err as { code?: string })?.code === "22P02") return NextResponse.json({ error: "Not found" }, { status: 404 });
  console.error("[social]", err instanceof Error ? err.stack || err.message : err);
  return NextResponse.json({ error: "Something went wrong" }, { status: 500 });
}

export function route<A extends unknown[]>(fn: (me: Me, req: Request, ...rest: A) => Promise<Response | unknown>) {
  return async (req: Request, ...rest: A): Promise<Response> => {
    try {
      if (!sameOrigin(req)) return NextResponse.json({ error: "Cross-site request refused" }, { status: 403 });
      const me = await currentUser();
      if (!me) return NextResponse.json({ error: "Not signed in" }, { status: 401 });
      const out = await fn(me, req, ...rest);
      return out instanceof Response ? out : NextResponse.json(out ?? { ok: true });
    } catch (err) {
      return fail(err);
    }
  };
}

export async function body<T = Record<string, unknown>>(req: Request): Promise<T> {
  try {
    const v = await req.json();
    if (v && typeof v === "object") return v as T;
  } catch {}
  throw new UserError("Bad request body");
}
