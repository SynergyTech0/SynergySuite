import type { ImapConfig } from "./mailer";

/**
 * A support mailbox in Microsoft 365, read and sent from through Microsoft Graph with the
 * company's own app registration (application permissions Mail.ReadWrite and Mail.Send). Microsoft
 * 365 no longer takes a password over IMAP, and a shared mailbox has none.
 *
 *   DESK_GRAPH_TENANT / _CLIENT_ID / _CLIENT_SECRET   the app registration
 *   DESK_GRAPH_MAILBOX                                the support mailbox's address
 *
 * When set, these are used instead of DESK_IMAP_* and DESK_SMTP_*.
 */
type Env = Record<string, string | undefined>;
export type GraphConfig = { tenant: string; clientId: string; clientSecret: string; mailbox: string; everyMs: number };

export function graphConfig(env: Env = process.env): GraphConfig | null {
  const { DESK_GRAPH_TENANT: tenant, DESK_GRAPH_CLIENT_ID: clientId, DESK_GRAPH_CLIENT_SECRET: clientSecret, DESK_GRAPH_MAILBOX: mailbox } = env;
  if (!tenant || !clientId || !clientSecret || !mailbox) return null;
  return { tenant, clientId, clientSecret, mailbox, everyMs: pollMs(env) };
}

export const pollMs = (env: Env): ImapConfig["everyMs"] => Math.max(15, Number(env.DESK_IMAP_POLL_SECONDS) || 120) * 1000;

let token: { value: string; until: number; key: string } | null = null;

async function appToken(c: GraphConfig): Promise<string> {
  const key = `${c.tenant}\n${c.clientId}\n${c.clientSecret}`;
  if (token && token.key === key && token.until > Date.now()) return token.value;
  const res = await fetch(`https://login.microsoftonline.com/${encodeURIComponent(c.tenant)}/oauth2/v2.0/token`, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ client_id: c.clientId, client_secret: c.clientSecret, grant_type: "client_credentials", scope: "https://graph.microsoft.com/.default" }).toString(),
    signal: AbortSignal.timeout(30_000),
  });
  const b = (await res.json().catch(() => ({}))) as { access_token?: string; expires_in?: number; error?: string };
  if (!res.ok || !b.access_token) throw new Error(`Microsoft refused the sign-in: ${b.error || res.status}`);
  token = { value: b.access_token, until: Date.now() + ((b.expires_in ?? 3600) - 300) * 1000, key };
  return token.value;
}

async function call(c: GraphConfig, path: string, init: { method?: string; body?: string; type?: string } = {}): Promise<Response> {
  const res = await fetch(`https://graph.microsoft.com/v1.0/users/${encodeURIComponent(c.mailbox)}${path}`, {
    method: init.method ?? "GET",
    headers: { authorization: `Bearer ${await appToken(c)}`, prefer: 'IdType="ImmutableId"', ...(init.body ? { "content-type": init.type ?? "application/json" } : {}) },
    body: init.body,
    signal: AbortSignal.timeout(60_000),
  });
  if (!res.ok) {
    const b = (await res.json().catch(() => ({}))) as { error?: { code?: string } };
    throw new Error(`Microsoft Graph: ${b.error?.code || res.status}`);
  }
  return res;
}

/** Unread mail in the inbox, oldest first: ids only. */
export async function unread(c: GraphConfig): Promise<string[]> {
  const res = await call(c, "/mailFolders/inbox/messages?$filter=isRead%20eq%20false&$select=id,receivedDateTime&$top=50");
  const b = (await res.json()) as { value: { id: string; receivedDateTime: string }[] };
  return b.value.sort((x, y) => x.receivedDateTime.localeCompare(y.receivedDateTime)).map((m) => m.id);
}

/** The whole message as MIME, parsed the same way as IMAP mail. */
export async function source(c: GraphConfig, id: string): Promise<Buffer> {
  return Buffer.from(await (await call(c, `/messages/${encodeURIComponent(id)}/$value`)).arrayBuffer());
}

export async function markRead(c: GraphConfig, id: string): Promise<void> {
  await call(c, `/messages/${encodeURIComponent(id)}`, { method: "PATCH", body: JSON.stringify({ isRead: true }) });
}

/** Sends a complete MIME message, so replies keep their threading headers. */
export async function sendMime(c: GraphConfig, raw: Buffer): Promise<void> {
  await call(c, "/sendMail", { method: "POST", body: raw.toString("base64"), type: "text/plain" });
}
