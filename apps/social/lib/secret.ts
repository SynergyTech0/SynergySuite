import { createCipheriv, createDecipheriv, createHmac, hkdfSync, randomBytes, timingSafeEqual } from "node:crypto";
import { publicUrl, UserError } from "./util";

const PREFIX = "enc:v1:";

function key(use: string): Buffer {
  const secret = process.env.SOCIAL_SECRET || (process.env.NODE_ENV === "production" ? "" : "local development only, never real");
  if (secret.length < 32) throw new UserError("Social is not set up yet: SOCIAL_SECRET is missing on the server", 503);
  return Buffer.from(hkdfSync("sha256", secret, "synergy-social", use, 32));
}

export function seal(plain: string, context: string): string {
  const iv = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", key("tokens"), iv);
  c.setAAD(Buffer.from(context));
  const body = Buffer.concat([c.update(plain, "utf8"), c.final()]);
  return PREFIX + Buffer.concat([iv, c.getAuthTag(), body]).toString("base64url");
}

export function open(stored: string, context: string): string {
  if (!stored.startsWith(PREFIX)) throw new Error("not a sealed value");
  const raw = Buffer.from(stored.slice(PREFIX.length), "base64url");
  const d = createDecipheriv("aes-256-gcm", key("tokens"), raw.subarray(0, 12));
  d.setAAD(Buffer.from(context));
  d.setAuthTag(raw.subarray(12, 28));
  return Buffer.concat([d.update(raw.subarray(28)), d.final()]).toString("utf8");
}

const sign = (id: string, until: number) => createHmac("sha256", key("media")).update(`${id}.${until}`).digest("base64url");

export function mediaLink(id: string, seconds = 6 * 3600): string {
  const until = Math.floor(Date.now() / 1000) + seconds;
  return `${publicUrl()}/m/${id}.mp4?e=${until}&s=${sign(id, until)}`;
}

export function mediaLinkOk(id: string, e: string | null, s: string | null): boolean {
  const until = Number(e);
  if (!Number.isSafeInteger(until) || until * 1000 < Date.now() || !s) return false;
  const a = Buffer.from(s);
  const b = Buffer.from(sign(id, until));
  return a.length === b.length && timingSafeEqual(a, b);
}

const ALPHABET = "abcdefghjkmnpqrstuvwxyz23456789";
export const shortCode = () => Array.from(randomBytes(9), (b) => ALPHABET[b % ALPHABET.length]).join("");
