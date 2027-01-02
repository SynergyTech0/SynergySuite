import { createReadStream } from "node:fs";
import { Readable } from "node:stream";

export class Rejected extends Error {}
export class NeedsLogin extends Rejected {}
export class Unsure extends Error {}
export class VideoFailed extends Error {}
export class Busy extends Error {
  constructor(message: string, public seconds = 0) {
    super(message);
  }
}

export const testBase = () => (process.env.NODE_ENV !== "production" ? (process.env.SOCIAL_TEST_PLATFORMS || "").replace(/\/+$/, "") : "");

export function place(url: string): string {
  const base = testBase();
  return base ? url.replace(/^https:\/\//, `${base}/`) : url;
}

type Call = {
  method?: string;
  token?: string;
  json?: unknown;
  form?: Record<string, string>;
  multipart?: FormData;
  file?: { path: string; start?: number; end?: number };
  headers?: Record<string, string>;
  seconds?: number;
  once?: boolean;
};

export type Reply = { status: number; data: any; headers: Headers };

const scrub = (s: string) => s.replace(/(access_token|refresh_token|client_secret|code|fb_exchange_token)=[^&\s"]+/gi, "$1=…").replace(/\s+/g, " ").slice(0, 300);

function reason(data: any, status: number): string {
  const e = data?.error;
  const said = typeof e === "string" ? data.error_description || e : e?.error_user_msg || e?.message || data?.detail || data?.title || data?.errors?.[0]?.message || data?.errors?.[0]?.detail;
  return scrub(String(said || `error ${status}`));
}

export async function call(who: string, url: string, c: Call = {}): Promise<Reply> {
  const headers: Record<string, string> = { ...c.headers };
  if (c.token) headers.authorization = `Bearer ${c.token}`;
  let body: BodyInit | undefined;
  if (c.json !== undefined) {
    headers["content-type"] = "application/json; charset=UTF-8";
    body = JSON.stringify(c.json);
  } else if (c.form) body = new URLSearchParams(c.form);
  else if (c.multipart) body = c.multipart;
  else if (c.file) body = Readable.toWeb(createReadStream(c.file.path, { start: c.file.start, end: c.file.end })) as unknown as BodyInit;
  let res: Response;
  let raw: string;
  try {
    res = await fetch(place(url), {
      method: c.method ?? (body === undefined ? "GET" : "POST"),
      headers,
      body,
      redirect: "manual",
      signal: AbortSignal.timeout((c.seconds ?? 60) * 1000),
      ...(c.file ? { duplex: "half" } : {}),
    } as RequestInit);
    raw = await res.text();
  } catch (e) {
    const said = `${who} did not answer (${scrub((e as Error).name === "TimeoutError" ? "timed out" : (e as Error).message)})`;
    throw c.once ? new Unsure(said) : new Busy(said);
  }
  let data: any = {};
  try {
    data = JSON.parse(raw.replace(/([:[,]\s*)(\d{16,})(?=\s*[,\]}])/g, '$1"$2"'));
  } catch {}
  const code = data?.error?.code;
  if (res.status === 429 || [4, 17, 32, 613].includes(code) || code === "rate_limit_exceeded") throw new Busy(`${who} says to slow down`, Number(res.headers.get("retry-after")) || 900);
  if (res.status === 401 || code === 190 || code === "access_token_invalid" || code === "scope_not_authorized" || data?.error === "invalid_grant") throw new NeedsLogin(`${who} needs you to connect again: ${reason(data, res.status)}`);
  if (res.status >= 500 || data?.error?.is_transient) {
    const said = `${who} had a problem: ${reason(data, res.status)}`;
    throw c.once ? new Unsure(said) : new Busy(said);
  }
  if (res.status >= 300 && res.status < 400) throw c.once ? new Unsure(`${who} sent an unexpected answer`) : new Rejected(`${who} sent an unexpected answer`);
  if (res.status >= 400 || (typeof code === "string" && code !== "ok")) throw new Rejected(`${who} refused it: ${reason(data, res.status)}`);
  return { status: res.status, data, headers: res.headers };
}
