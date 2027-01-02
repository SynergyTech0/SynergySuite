import { lookup } from "node:dns/promises";
import type { IncomingMessage } from "node:http";
import https from "node:https";
import net from "node:net";
import { Readable } from "node:stream";
import { testBase } from "./platforms/http";
import { maxUpload } from "./store";
import { clean, text, UserError } from "./util";

const blocked = new net.BlockList();
for (const [a, n] of [["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8], ["169.254.0.0", 16], ["172.16.0.0", 12], ["192.0.0.0", 24], ["192.0.2.0", 24], ["192.88.99.0", 24], ["192.168.0.0", 16], ["198.18.0.0", 15], ["198.51.100.0", 24], ["203.0.113.0", 24], ["224.0.0.0", 4], ["240.0.0.0", 4]] as const) blocked.addSubnet(a, n, "ipv4");
const publicV6 = new net.BlockList();
publicV6.addSubnet("2000::", 3, "ipv6");
const oddV6 = new net.BlockList();
for (const [a, n] of [["2001::", 23], ["2001:db8::", 32], ["2002::", 16], ["3fff::", 20]] as const) oddV6.addSubnet(a, n, "ipv6");

export function isPublicAddress(ip: string): boolean {
  const family = net.isIP(ip);
  if (family === 4) return !blocked.check(ip, "ipv4");
  return family === 6 && publicV6.check(ip, "ipv6") && !oddV6.check(ip, "ipv6");
}

const NO = "Give a direct https link to the video file";

async function visit(raw: string): Promise<{ url: URL; res: IncomingMessage }> {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new UserError(NO);
  }
  if (url.protocol !== "https:" || url.username || url.password || (url.port && url.port !== "443")) throw new UserError(NO);
  const host = url.hostname.replace(/^\[|\]$/g, "");
  const found = net.isIP(host) ? [{ address: host, family: net.isIP(host) }] : await lookup(host, { all: true }).catch(() => []);
  if (!found.length || !found.every((f) => isPublicAddress(f.address))) throw new UserError("That video address can't be reached");
  const to = found[0];
  const res = await new Promise<IncomingMessage>((resolve, reject) => {
    const req = https.get(url, {
      headers: { "user-agent": "SynergySocial/1.0", accept: "video/*,*/*;q=0.5" },
      lookup: (_h, o, cb) => ((o as { all?: boolean }).all ? (cb as unknown as (e: null, a: { address: string; family: number }[]) => void)(null, [to]) : cb(null, to.address, to.family)),
    }, resolve);
    req.setTimeout(20_000, () => req.destroy(new Error("timed out")));
    req.on("error", reject);
  }).catch(() => {
    throw new UserError("That video address didn't answer");
  });
  return { url, res };
}

export type Opened = { name: string; body: ReadableStream<Uint8Array>; stop: () => void };

const nameOf = (u: URL) => {
  const last = u.pathname.split("/").pop() || "";
  try {
    return clean(text(decodeURIComponent(last), 200));
  } catch {
    return text(last, 200);
  }
};

export async function openVideo(given: string): Promise<Opened> {
  const raw = text(given, 4000);
  const base = testBase();
  if (base && raw.startsWith(`${base}/`)) {
    const r = await fetch(raw);
    return { name: nameOf(new URL(raw)), body: r.body!, stop: () => undefined };
  }
  let next = raw;
  for (let hop = 0; hop < 6; hop++) {
    const { url, res } = await visit(next);
    const code = res.statusCode ?? 0;
    if (code >= 300 && code < 400 && res.headers.location) {
      res.destroy();
      next = new URL(res.headers.location, url).toString();
      continue;
    }
    const type = String(res.headers["content-type"] ?? "");
    const problem = code !== 200 ? `That video address answered with an error (${code})`
      : /^(text\/|application\/(json|xml|xhtml))/i.test(type) ? "That link opens a web page, not a video file. Use the direct download link."
      : Number(res.headers["content-length"] ?? 0) > maxUpload() ? `The video is over ${Math.round(maxUpload() / 1024 ** 2)} MB` : "";
    if (problem) {
      res.destroy();
      throw new UserError(problem);
    }
    const limit = setTimeout(() => res.destroy(new Error("took too long")), 20 * 60_000);
    res.on("close", () => clearTimeout(limit));
    return { name: nameOf(url) || "Video", body: Readable.toWeb(res) as unknown as ReadableStream<Uint8Array>, stop: () => res.destroy() };
  }
  throw new UserError("That video address sent us around in circles");
}
