import { createHash, randomBytes } from "node:crypto";
import { q } from "./db";
import { clean, needId, publicUrl, text, UserError } from "./util";

export const mcpUrl = () => `${publicUrl()}/mcp`;
const ACCESS = 3600;
const REFRESH = 90 * 86400;
const CODE = 120;
const GRACE = 120;

export class OauthError extends Error {
  constructor(public code: string, message: string, public status = 400) {
    super(message);
  }
}

type Client = { id: string; name: string; redirects: string[] };
const BUILT_IN: Record<string, Client> = { muse: { id: "muse", name: "Muse", redirects: ["https://agent.meta.ai/api/hatch/oauth/callback"] } };
const FAMILIAR = ["claude.ai", "claude.com", "chatgpt.com", "openai.com", "grok.com", "x.ai", "meta.ai", "googleusercontent.com", "google.com", "cursor.com", "perplexity.ai", "mistral.ai"];
const APP_SCHEMES = ["claude:", "cursor:", "vscode:", "vscode-insiders:", "windsurf:"];

const hash = (s: string) => createHash("sha256").update(s).digest("base64url");
const isLoopback = (u: URL) => ["localhost", "127.0.0.1", "[::1]"].includes(u.hostname);

function goodRedirect(v: unknown): v is string {
  if (typeof v !== "string" || v.length > 1000) return false;
  try {
    const u = new URL(v);
    if (u.hash || u.username || u.password) return false;
    return u.protocol === "https:" || (u.protocol === "http:" && isLoopback(u)) || APP_SCHEMES.includes(u.protocol);
  } catch {
    return false;
  }
}

function sameRedirect(registered: string, given: string): boolean {
  if (registered === given) return true;
  const a = new URL(registered);
  const b = new URL(given);
  return a.protocol === "http:" && b.protocol === "http:" && isLoopback(a) && a.hostname === b.hostname && a.pathname === b.pathname && a.search === b.search;
}

export async function register(b: Record<string, unknown>) {
  const redirects = Array.isArray(b.redirect_uris) ? b.redirect_uris : [];
  if (!redirects.length || redirects.length > 10 || !redirects.every(goodRedirect)) throw new OauthError("invalid_redirect_uri", "Every redirect address must use https, this computer, or a known app");
  const [{ n }] = await q<{ n: number }>("SELECT count(*)::int AS n FROM ai_clients WHERE created_at > now() - interval '1 hour'");
  if (n >= 300) throw new OauthError("temporarily_unavailable", "Too many apps are registering. Try again later.", 429);
  const id = `ai_${randomBytes(18).toString("base64url")}`;
  const name = clean(text(b.client_name, 60)) || "AI app";
  await q("INSERT INTO ai_clients (id, name, redirects) VALUES ($1,$2,$3)", [id, name, JSON.stringify(redirects)]);
  return {
    client_id: id, client_id_issued_at: Math.floor(Date.now() / 1000), client_name: name, redirect_uris: redirects,
    grant_types: ["authorization_code", "refresh_token"], response_types: ["code"], token_endpoint_auth_method: "none", scope: "social",
  };
}

async function client(id: string): Promise<Client | null> {
  if (Object.hasOwn(BUILT_IN, id)) return BUILT_IN[id];
  const [c] = await q<{ id: string; name: string; redirects: string }>("SELECT id, name, redirects FROM ai_clients WHERE id = $1", [id]);
  return c ? { ...c, redirects: JSON.parse(c.redirects) } : null;
}

function rightResource(v: string | null | undefined): boolean {
  if (!v) return true;
  const plain = v.replace(/\/+$/, "");
  return plain === mcpUrl() || plain === publicUrl();
}

export type Ask = { clientId: string; name: string; redirect: string; host: string; familiar: boolean; challenge: string; state: string };

export async function readAsk(p: Record<string, unknown>): Promise<Ask> {
  const one = (k: string) => (typeof p[k] === "string" ? (p[k] as string).slice(0, 2000) : "");
  const c = await client(one("client_id"));
  if (!c) throw new UserError("Social doesn't know that AI app. Remove the connector in your AI app and add it again.");
  const given = one("redirect_uri") || (c.redirects.length === 1 ? c.redirects[0] : "");
  if (!goodRedirect(given) || !c.redirects.some((r) => sameRedirect(r, given))) throw new UserError("That AI app asked to send you somewhere it didn't register. Nothing was connected.");
  if (one("response_type") !== "code" || one("code_challenge_method") !== "S256" || !/^[A-Za-z0-9_-]{43}$/.test(one("code_challenge"))) throw new UserError("That AI app didn't ask in a safe way, so it can't be connected.");
  if (!rightResource(one("resource"))) throw new UserError("That AI app asked for a different service, not Social.");
  const u = new URL(given);
  const host = isLoopback(u) ? "an app on this computer" : u.protocol === "https:" ? u.hostname : `the ${u.protocol.slice(0, -1)} app`;
  return { clientId: c.id, name: c.name, redirect: given, host, familiar: u.protocol !== "https:" || FAMILIAR.some((h) => u.hostname === h || u.hostname.endsWith(`.${h}`)), challenge: one("code_challenge"), state: one("state") };
}

function back(ask: Ask, add: Record<string, string>): string {
  const u = new URL(ask.redirect);
  for (const [k, v] of Object.entries({ ...add, ...(ask.state ? { state: ask.state } : {}), iss: publicUrl() })) u.searchParams.set(k, v);
  return u.toString();
}

export const refuse = async (p: Record<string, unknown>) => back(await readAsk(p), { error: "access_denied" });

export async function allow(owner: string, p: Record<string, unknown>, wanted: unknown): Promise<string> {
  const ask = await readAsk(p);
  const base = clean(text(wanted, 40)) || ask.name.slice(0, 40);
  const taken = new Set((await q<{ name: string }>("SELECT name FROM ai_apps WHERE owner = $1 AND connected_at IS NOT NULL", [owner])).map((a) => a.name.toLowerCase()));
  if (taken.size >= 30) throw new UserError("You have 30 AIs connected. Disconnect one first.", 409);
  let name = base;
  for (let i = 2; taken.has(name.toLowerCase()); i++) name = `${base} ${i}`;
  const [app] = await q<{ id: string }>("INSERT INTO ai_apps (owner, client_id, name) VALUES ($1,$2,$3) RETURNING id", [owner, ask.clientId, name]);
  const code = randomBytes(32).toString("base64url");
  await q("INSERT INTO ai_tokens (hash, app_id, kind, challenge, redirect, expires_at) VALUES ($1,$2,'code',$3,$4, now() + $5::float8 * interval '1 second')", [hash(code), app.id, ask.challenge, ask.redirect, CODE]);
  return back(ask, { code });
}

async function issue(appId: string) {
  const access = `sa_${randomBytes(32).toString("base64url")}`;
  const refresh = `sr_${randomBytes(32).toString("base64url")}`;
  await q(
    `INSERT INTO ai_tokens (hash, app_id, kind, expires_at) VALUES ($1,$3,'access', now() + $4::float8 * interval '1 second'), ($2,$3,'refresh', now() + $5::float8 * interval '1 second')`,
    [hash(access), hash(refresh), appId, ACCESS, REFRESH]);
  return { access_token: access, token_type: "Bearer", expires_in: ACCESS, refresh_token: refresh, scope: "social" };
}

const invalid = () => new OauthError("invalid_grant", "That sign-in has ended. Connect again.");

export async function token(f: Record<string, string | undefined>) {
  if (!rightResource(f.resource)) throw new OauthError("invalid_target", "That is a different service");
  const kind = f.grant_type === "authorization_code" ? "code" : f.grant_type === "refresh_token" ? "refresh" : "";
  if (!kind) throw new OauthError("unsupported_grant_type", "Use authorization_code or refresh_token");
  const secret = hash((kind === "code" ? f.code : f.refresh_token) || "-");
  const [t] = await q<{ app_id: string; client_id: string; challenge: string | null; redirect: string | null }>(
    "SELECT t.app_id, a.client_id, t.challenge, t.redirect FROM ai_tokens t JOIN ai_apps a ON a.id = t.app_id WHERE t.hash = $1 AND t.kind = $2 AND t.expires_at > now()", [secret, kind]);
  if (!t || t.client_id !== f.client_id) throw invalid();
  if (kind === "code") {
    if (!f.code_verifier || hash(f.code_verifier) !== t.challenge || (f.redirect_uri && f.redirect_uri !== t.redirect)) throw invalid();
    const mine = await q("UPDATE ai_tokens SET used_at = now() WHERE hash = $1 AND used_at IS NULL RETURNING hash", [secret]);
    if (!mine.length) throw invalid();
    await q("UPDATE ai_apps SET connected_at = now(), last_used = now() WHERE id = $1", [t.app_id]);
    return issue(t.app_id);
  }
  await q("UPDATE ai_tokens SET used_at = COALESCE(used_at, now()) WHERE hash = $1", [secret]);
  const [used] = await q<{ late: boolean }>("SELECT used_at < now() - $2::float8 * interval '1 second' AS late FROM ai_tokens WHERE hash = $1", [secret, GRACE]);
  if (!used || used.late) {
    await q("DELETE FROM ai_apps WHERE id = $1", [t.app_id]);
    throw invalid();
  }
  return issue(t.app_id);
}

export async function revoke(given: string | undefined): Promise<void> {
  if (given) await q("DELETE FROM ai_apps WHERE id IN (SELECT app_id FROM ai_tokens WHERE hash = $1 AND kind <> 'code')", [hash(given)]);
}

export type Caller = { id: string; owner: string; name: string };

export async function callerOf(authorization: string | null): Promise<Caller | null> {
  const given = /^Bearer (sa_[A-Za-z0-9_-]{43})$/i.exec(authorization ?? "")?.[1];
  if (!given) return null;
  const [a] = await q<Caller>("SELECT a.id, a.owner, a.name FROM ai_tokens t JOIN ai_apps a ON a.id = t.app_id WHERE t.hash = $1 AND t.kind = 'access' AND t.expires_at > now()", [hash(given)]);
  if (!a) return null;
  await q("UPDATE ai_apps SET last_used = now() WHERE id = $1 AND (last_used IS NULL OR last_used < now() - interval '1 minute')", [a.id]);
  return a;
}

export const listAis = (owner: string) => q<{ id: string; name: string; last_used: string | null }>("SELECT id, name, last_used FROM ai_apps WHERE owner = $1 AND connected_at IS NOT NULL ORDER BY connected_at", [owner]);

export async function disconnectAi(owner: string, id: string): Promise<void> {
  if (!(await q("DELETE FROM ai_apps WHERE id = $1 AND owner = $2 RETURNING id", [needId(id), owner])).length) throw new UserError("Not found", 404);
}

export async function tidyAis(): Promise<void> {
  await q("DELETE FROM ai_tokens WHERE expires_at < now() OR (kind = 'refresh' AND used_at < now() - interval '30 days')");
  await q("DELETE FROM ai_apps a WHERE a.created_at < now() - interval '1 hour' AND NOT EXISTS (SELECT 1 FROM ai_tokens t WHERE t.app_id = a.id)");
  await q("DELETE FROM ai_clients c WHERE c.created_at < now() - interval '180 days' AND NOT EXISTS (SELECT 1 FROM ai_apps a WHERE a.client_id = c.id)");
}
