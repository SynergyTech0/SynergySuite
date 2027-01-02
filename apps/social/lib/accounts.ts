import { createHash, randomBytes } from "node:crypto";
import { db, q, ready } from "./db";
import { GRAPH } from "./platforms/meta";
import { call, NeedsLogin, testBase } from "./platforms/http";
import { creator } from "./platforms/tiktok";
import type { Platform } from "./rules";
import { open, seal } from "./secret";
import { needId, publicUrl, text, UserError } from "./util";

export const GROUPS = {
  meta: { name: "Instagram and Facebook", idName: "App ID", secretName: "App secret" },
  google: { name: "YouTube", idName: "Client ID", secretName: "Client secret" },
  tiktok: { name: "TikTok", idName: "Client key", secretName: "Client secret" },
  x: { name: "X", idName: "Client ID", secretName: "Client secret" },
} as const;
export type Group = keyof typeof GROUPS;
const groupOf: Record<Platform, Group> = { instagram: "meta", facebook: "meta", youtube: "google", tiktok: "tiktok", x: "x" };

export function needGroup(v: unknown): Group {
  if (typeof v !== "string" || !Object.hasOwn(GROUPS, v)) throw new UserError("Not found", 404);
  return v as Group;
}

export const callbackUrl = (g: Group) => `${publicUrl()}/api/connect/${g}/callback`;

type Keys = { id: string; secret: string };

async function keys(g: Group): Promise<Keys> {
  const [row] = await q<{ client_id: string; client_secret: string }>("SELECT client_id, client_secret FROM platform_apps WHERE platform = $1", [g]);
  if (!row) throw new UserError(`${GROUPS[g].name} isn't set up yet. Ask an admin to add its keys.`, 409);
  return { id: row.client_id, secret: open(row.client_secret, `app:${g}`) };
}

export async function platformApps() {
  const rows = await q<{ platform: string; client_id: string; reviewed: boolean }>("SELECT platform, client_id, reviewed FROM platform_apps");
  return (Object.keys(GROUPS) as Group[]).map((id) => {
    const row = rows.find((r) => r.platform === id);
    return { id, ...GROUPS[id], callback: callbackUrl(id), ready: !!row, clientId: row?.client_id ?? "", reviewed: !!row?.reviewed };
  });
}

export async function savePlatformApp(by: string, g: Group, b: { clientId?: unknown; secret?: unknown; reviewed?: unknown }): Promise<void> {
  const id = text(b.clientId, 300);
  const secret = text(b.secret, 500);
  const [had] = await q("SELECT 1 FROM platform_apps WHERE platform = $1", [g]);
  if (!id || (!secret && !had)) throw new UserError(`Enter the ${GROUPS[g].idName} and the ${GROUPS[g].secretName}`);
  if (!secret) {
    await q("UPDATE platform_apps SET client_id = $2, reviewed = $3, updated_by = $4, updated_at = now() WHERE platform = $1", [g, id, b.reviewed === true, by]);
    return;
  }
  await q(
    `INSERT INTO platform_apps (platform, client_id, client_secret, reviewed, updated_by) VALUES ($1,$2,$3,$4,$5)
     ON CONFLICT (platform) DO UPDATE SET client_id = EXCLUDED.client_id, client_secret = EXCLUDED.client_secret, reviewed = EXCLUDED.reviewed, updated_by = EXCLUDED.updated_by, updated_at = now()`,
    [g, id, seal(secret, `app:${g}`), b.reviewed === true, by],
  );
}

const SCOPES: Record<Group, string> = {
  meta: "pages_show_list,pages_read_engagement,pages_manage_posts,read_insights,business_management,instagram_basic,instagram_content_publish,instagram_manage_insights",
  google: "https://www.googleapis.com/auth/youtube.upload https://www.googleapis.com/auth/youtube.readonly",
  tiktok: "user.info.basic,video.publish,video.upload,video.list",
  x: "tweet.read tweet.write users.read media.write offline.access",
};

const hash = (s: string) => createHash("sha256").update(s).digest("base64url");

export async function startConnect(owner: string, g: Group): Promise<string> {
  const { id } = await keys(g);
  const state = randomBytes(24).toString("base64url");
  const verifier = randomBytes(48).toString("base64url");
  await q("DELETE FROM oauth_states WHERE expires_at < now()");
  await q("INSERT INTO oauth_states (state, owner, platform, verifier, expires_at) VALUES ($1,$2,$3,$4, now() + interval '15 minutes')", [hash(state), owner, g, seal(verifier, "state")]);
  const common = { redirect_uri: callbackUrl(g), response_type: "code", scope: SCOPES[g], state };
  const at = (url: string, p: Record<string, string>) => `${testBase() ? url.replace("https://", `${testBase()}/`) : url}?${new URLSearchParams(p)}`;
  if (g === "meta") return at("https://www.facebook.com/v27.0/dialog/oauth", { client_id: id, ...common });
  if (g === "google") return at("https://accounts.google.com/o/oauth2/v2/auth", { client_id: id, ...common, access_type: "offline", prompt: "consent", code_challenge: hash(verifier), code_challenge_method: "S256" });
  if (g === "tiktok") return at("https://www.tiktok.com/v2/auth/authorize/", { client_key: id, ...common });
  return at("https://x.com/i/oauth2/authorize", { client_id: id, ...common, code_challenge: hash(verifier), code_challenge_method: "S256" });
}

type Found = { platform: Platform; externalId: string; handle: string; access: string; refresh?: string; seconds?: number };

export async function finishConnect(owner: string, g: Group, p: URLSearchParams): Promise<string[]> {
  const [st] = await q<{ verifier: string }>("DELETE FROM oauth_states WHERE state = $1 AND owner = $2 AND platform = $3 AND expires_at > now() RETURNING verifier", [hash(p.get("state") ?? ""), owner, g]);
  if (!st) throw new UserError("That sign-in ran out or wasn't started here. Press Connect again.");
  const code = p.get("code");
  if (!code) throw new UserError("You didn't allow the connection, so nothing was added.");
  const found = await exchange(g, await keys(g), code, open(st.verifier, "state"));
  if (!found.length) throw new UserError(g === "meta" ? "No Facebook Page was shared. Instagram needs a professional account linked to a Page you manage." : "No channel was found on that account.");
  for (const f of found) {
    const ctx = `acct:${owner}:${f.platform}:${f.externalId}`;
    await q(
      `INSERT INTO accounts (owner, platform, external_id, handle, access_token, refresh_token, expires_at)
       VALUES ($1,$2,$3,$4,$5,$6, CASE WHEN $7::int IS NULL THEN NULL ELSE now() + $7::int * interval '1 second' END)
       ON CONFLICT (owner, platform, external_id) DO UPDATE SET handle = EXCLUDED.handle, access_token = EXCLUDED.access_token,
         refresh_token = EXCLUDED.refresh_token, expires_at = EXCLUDED.expires_at, connected = true, error = NULL`,
      [owner, f.platform, f.externalId, f.handle, seal(f.access, ctx), f.refresh ? seal(f.refresh, ctx) : null, f.seconds ?? null],
    );
  }
  return found.map((f) => f.handle);
}

const basic = (k: Keys) => ({ authorization: `Basic ${Buffer.from(`${encodeURIComponent(k.id)}:${encodeURIComponent(k.secret)}`).toString("base64")}` });

async function exchange(g: Group, k: Keys, code: string, verifier: string): Promise<Found[]> {
  const redirect_uri = callbackUrl(g);
  if (g === "meta") {
    const first = await call("Facebook", `${GRAPH}/oauth/access_token`, { form: { client_id: k.id, client_secret: k.secret, redirect_uri, code } });
    const long = await call("Facebook", `${GRAPH}/oauth/access_token`, { form: { grant_type: "fb_exchange_token", client_id: k.id, client_secret: k.secret, fb_exchange_token: first.data.access_token } });
    const out: Found[] = [];
    let after = "";
    for (let page = 0; page < 10; page++) {
      const { data } = await call("Facebook", `${GRAPH}/me/accounts?${new URLSearchParams({ fields: "id,name,access_token,instagram_business_account{id,username}", limit: "50", ...(after ? { after } : {}) })}`, { token: long.data.access_token });
      for (const f of data.data ?? []) {
        if (!f.access_token) continue;
        out.push({ platform: "facebook", externalId: String(f.id), handle: f.name, access: f.access_token });
        if (f.instagram_business_account?.id) out.push({ platform: "instagram", externalId: String(f.instagram_business_account.id), handle: f.instagram_business_account.username, access: f.access_token });
      }
      after = data.paging?.next ? data.paging.cursors?.after ?? "" : "";
      if (!after) break;
    }
    return out;
  }
  if (g === "google") {
    const { data: t } = await call("YouTube", "https://oauth2.googleapis.com/token", { form: { grant_type: "authorization_code", client_id: k.id, client_secret: k.secret, redirect_uri, code, code_verifier: verifier } });
    const { data } = await call("YouTube", "https://www.googleapis.com/youtube/v3/channels?part=snippet&mine=true", { token: t.access_token });
    return (data.items ?? []).map((c: any) => ({ platform: "youtube", externalId: c.id, handle: c.snippet?.title ?? "", access: t.access_token, refresh: t.refresh_token, seconds: t.expires_in }));
  }
  if (g === "tiktok") {
    const { data: t } = await call("TikTok", "https://open.tiktokapis.com/v2/oauth/token/", { form: { grant_type: "authorization_code", client_key: k.id, client_secret: k.secret, redirect_uri, code } });
    if (!t.access_token || !t.open_id) throw new UserError("TikTok did not finish the sign-in. Press Connect again.");
    const c = await creator(t.access_token);
    return [{ platform: "tiktok", externalId: t.open_id, handle: c.username || c.nickname, access: t.access_token, refresh: t.refresh_token, seconds: t.expires_in }];
  }
  const { data: t } = await call("X", "https://api.x.com/2/oauth2/token", { headers: basic(k), form: { grant_type: "authorization_code", redirect_uri, code, code_verifier: verifier } });
  const { data } = await call("X", "https://api.x.com/2/users/me", { token: t.access_token });
  return [{ platform: "x", externalId: data.data.id, handle: data.data.username, access: t.access_token, refresh: t.refresh_token, seconds: t.expires_in }];
}

export type Account = { id: string; platform: Platform; handle: string; connected: boolean; error: string | null };
export const listAccounts = (owner: string) => q<Account>("SELECT id, platform, handle, connected, error FROM accounts WHERE owner = $1 ORDER BY platform, handle", [owner]);

export async function disconnect(owner: string, id: string): Promise<void> {
  const [a] = await q<Row>("SELECT * FROM accounts WHERE id = $1 AND owner = $2", [needId(id), owner]);
  if (!a) throw new UserError("Not found", 404);
  await q("UPDATE targets SET state = 'failed', note = 'The account was disconnected' WHERE account_id = $1 AND state = 'scheduled'", [id]);
  await q("UPDATE accounts SET connected = false, access_token = NULL, refresh_token = NULL, expires_at = NULL, error = NULL WHERE id = $1", [id]);
  const g = groupOf[a.platform];
  const token = a.refresh_token || a.access_token;
  if (!token || g === "meta") return;
  const k = await keys(g).catch(() => null);
  const t = open(token, ctxOf(a));
  if (g === "google") await call("YouTube", "https://oauth2.googleapis.com/revoke", { form: { token: t } }).catch(() => undefined);
  else if (k && g === "x") await call("X", "https://api.x.com/2/oauth2/revoke", { headers: basic(k), form: { token: t } }).catch(() => undefined);
  else if (k && a.access_token) await call("TikTok", "https://open.tiktokapis.com/v2/oauth/revoke/", { form: { client_key: k.id, client_secret: k.secret, token: open(a.access_token, ctxOf(a)) } }).catch(() => undefined);
}

type Row = { id: string; owner: string; platform: Platform; external_id: string; handle: string; connected: boolean; access_token: string | null; refresh_token: string | null; expires_at: Date | null };
const ctxOf = (a: Row) => `acct:${a.owner}:${a.platform}:${a.external_id}`;

export async function freshToken(accountId: string): Promise<{ token: string; externalId: string; handle: string }> {
  await ready();
  const client = await db().pool.connect();
  try {
    await client.query("BEGIN");
    const a = (await client.query("SELECT * FROM accounts WHERE id = $1 FOR UPDATE", [accountId])).rows[0] as Row | undefined;
    if (!a?.connected || !a.access_token) throw new NeedsLogin("Connect this account again");
    let token = open(a.access_token, ctxOf(a));
    if (a.expires_at && a.expires_at.getTime() < Date.now() + 5 * 60_000) {
      if (!a.refresh_token) throw new NeedsLogin("Connect this account again");
      const t = await renew(groupOf[a.platform], open(a.refresh_token, ctxOf(a)));
      token = t.access_token;
      await client.query("UPDATE accounts SET access_token = $2, refresh_token = COALESCE($3, refresh_token), expires_at = now() + $4::int * interval '1 second', error = NULL WHERE id = $1", [
        a.id, seal(token, ctxOf(a)), t.refresh_token ? seal(t.refresh_token, ctxOf(a)) : null, Number(t.expires_in) || 3600,
      ]);
    }
    await client.query("COMMIT");
    return { token, externalId: a.external_id, handle: a.handle };
  } catch (e) {
    await client.query("ROLLBACK").catch(() => undefined);
    if (e instanceof NeedsLogin) await q("UPDATE accounts SET error = $2 WHERE id = $1", [accountId, e.message]).catch(() => undefined);
    throw e;
  } finally {
    client.release();
  }
}

async function renew(g: Group, refresh_token: string): Promise<{ access_token: string; refresh_token?: string; expires_in: number }> {
  const k = await keys(g);
  const form = { grant_type: "refresh_token", refresh_token };
  const r =
    g === "google" ? await call("YouTube", "https://oauth2.googleapis.com/token", { form: { ...form, client_id: k.id, client_secret: k.secret } })
    : g === "tiktok" ? await call("TikTok", "https://open.tiktokapis.com/v2/oauth/token/", { form: { ...form, client_key: k.id, client_secret: k.secret } })
    : await call("X", "https://api.x.com/2/oauth2/token", { headers: basic(k), form });
  if (!r.data.access_token) throw new NeedsLogin("Connect this account again");
  return r.data;
}

export async function tiktokCreator(owner: string, id: string) {
  const [a] = await q("SELECT 1 FROM accounts WHERE id = $1 AND owner = $2 AND platform = 'tiktok'", [needId(id), owner]);
  if (!a) throw new UserError("Not found", 404);
  return creator((await freshToken(id)).token);
}
