export class UserError extends Error {
  constructor(message: string, public status = 400) {
    super(message);
  }
}

export function text(v: unknown, max = 500): string {
  return String(v ?? "").replace(/\u0000/g, "").trim().slice(0, max);
}

const HIDDEN = /[\u00ad\u200b\u2060-\u2064\u2066-\u2069\u202a-\u202e\ufeff\u{e0000}-\u{e007f}]/gu;
export const clean = (v: string) => v.replace(HIDDEN, "").trim();

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const isId = (v: unknown): v is string => typeof v === "string" && UUID.test(v);

export function needId(v: unknown): string {
  if (!isId(v)) throw new UserError("Not found", 404);
  return v.toLowerCase();
}

export function webAddress(v: unknown): string {
  let url: URL;
  try {
    url = new URL(text(v, 2000));
  } catch {
    throw new UserError("Enter the full link, starting with https://");
  }
  if ((url.protocol !== "https:" && url.protocol !== "http:") || url.username || url.password || !url.hostname.includes(".")) {
    throw new UserError("Enter the full link, starting with https://");
  }
  return url.toString();
}

export function publicUrl(): string {
  if (process.env.SOCIAL_PUBLIC_URL) return process.env.SOCIAL_PUBLIC_URL.replace(/\/+$/, "");
  return process.env.SUITE_DOMAIN ? `https://social.${process.env.SUITE_DOMAIN}` : "http://localhost:3960";
}
