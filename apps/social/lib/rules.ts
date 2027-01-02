export const PLATFORMS = ["instagram", "facebook", "youtube", "tiktok", "x"] as const;
export type Platform = (typeof PLATFORMS)[number];
export const isPlatform = (v: string): v is Platform => (PLATFORMS as readonly string[]).includes(v);

type Rule = { name: string; caption: number; title: number; minSeconds: number; maxSeconds: number; maxBytes: number; clickable: boolean };
const MB = 1024 ** 2;
export const RULES: Record<Platform, Rule> = {
  instagram: { name: "Instagram", caption: 2200, title: 0, minSeconds: 3, maxSeconds: 900, maxBytes: 300 * MB, clickable: false },
  facebook: { name: "Facebook Page", caption: 5000, title: 0, minSeconds: 1, maxSeconds: 14400, maxBytes: 2048 * MB, clickable: true },
  youtube: { name: "YouTube", caption: 5000, title: 100, minSeconds: 1, maxSeconds: 43200, maxBytes: 2048 * MB, clickable: true },
  tiktok: { name: "TikTok", caption: 2200, title: 0, minSeconds: 3, maxSeconds: 600, maxBytes: 2048 * MB, clickable: false },
  x: { name: "X", caption: 280, title: 0, minSeconds: 1, maxSeconds: 140, maxBytes: 512 * MB, clickable: true },
};

export type TikTokOptions = { mode: "direct" | "inbox"; privacy: string; comment: boolean; duet: boolean; stitch: boolean; own: boolean };
export type Options = Partial<TikTokOptions> & { kids?: boolean };

const WIDE = /[\u1100-\u115f\u2e80-\ua4cf\uac00-\ud7a3\uf900-\ufaff\ufe30-\ufe6f\uff00-\uff60\uffe0-\uffe6]|\p{Extended_Pictographic}/u;

export function captionLength(platform: Platform, caption: string): number {
  if (platform !== "x") return caption.length;
  let n = 0;
  const rest = caption.replace(/https?:\/\/\S+/g, () => {
    n += 23;
    return "";
  });
  for (const ch of rest) n += WIDE.test(ch) ? 2 : 1;
  return n;
}

const DISCLOSED = /(^|[^\p{L}\p{N}_])(#ad|#advertisement|#sponsored|ad:|paid partnership)(?![\p{L}\p{N}_])/iu;
export const saysAd = (caption: string) => DISCLOSED.test(caption.slice(0, 120));

export type Checkable = { platform: Platform; handle: string; connected: boolean; caption: string; title: string; options: Options };

export function problems(t: Checkable, media: { seconds: number; bytes: number }, ad: boolean): string[] {
  const r = RULES[t.platform];
  const out: string[] = [];
  const at = `${r.name}: `;
  if (!t.connected) out.push(`${at}connect ${t.handle || "the account"} again first`);
  const inbox = t.platform === "tiktok" && t.options.mode === "inbox";
  if (!t.caption.trim() && !inbox) out.push(`${at}write a caption`);
  const len = captionLength(t.platform, t.caption);
  if (len > r.caption) out.push(`${at}the caption is ${len - r.caption} characters too long`);
  if (r.title && !t.title.trim()) out.push(`${at}add a title`);
  if (r.title && t.title.length > r.title) out.push(`${at}the title is over ${r.title} characters`);
  if (/[<>]/.test(t.title) || (t.platform === "youtube" && /[<>]/.test(t.caption))) out.push(`${at}take out the < and > signs`);
  if (ad && !inbox && !saysAd(t.caption)) out.push(`${at}say it is an ad near the start, for example #ad`);
  if (media.seconds && media.seconds < r.minSeconds) out.push(`${at}the video must be at least ${r.minSeconds} seconds`);
  if (media.seconds > r.maxSeconds) out.push(`${at}the video is over ${r.maxSeconds >= 120 ? `${Math.floor(r.maxSeconds / 60)} minutes${r.maxSeconds % 60 ? ` ${r.maxSeconds % 60} seconds` : ""}` : `${r.maxSeconds} seconds`}`);
  if (media.bytes > r.maxBytes) out.push(`${at}the video is over ${Math.round(r.maxBytes / MB)} MB`);
  if (t.platform === "youtube" && typeof t.options.kids !== "boolean") out.push(`${at}say whether the video is made for children`);
  if (t.platform === "tiktok" && !inbox) {
    if (!t.options.privacy) out.push(`${at}choose who can see it`);
    if (ad && t.options.privacy === "SELF_ONLY") out.push(`${at}an ad can't be private`);
  }
  return out;
}

export function compose(platform: Platform, written: string, link: { url: string; name: string } | null, ad: boolean, bio: string): string {
  let out = written.trim();
  if (ad && !saysAd(out)) out = `#ad ${out}`;
  if (!link) return fit(platform, out, "");
  const tail = RULES[platform].clickable ? link.url : bio ? `🔗 ${link.name}: link in bio` : "";
  return fit(platform, out, tail && !out.includes(tail) ? tail : "");
}

function fit(platform: Platform, head: string, tail: string): string {
  const max = RULES[platform].caption;
  const join = (h: string) => (tail ? `${h}\n\n${tail}` : h);
  if (captionLength(platform, join(head)) <= max) return join(head);
  const chars = Array.from(head);
  while (chars.length && captionLength(platform, join(`${chars.join("").trimEnd()}…`)) > max) chars.pop();
  const cut = chars.join("");
  const space = cut.lastIndexOf(" ");
  return join(`${(space > cut.length * 0.6 ? cut.slice(0, space) : cut).trimEnd()}…`);
}

export const countsClicks = (url: string) => !/(^|\.)(amazon\.[a-z.]{2,6}|amzn\.(to|com|eu|asia)|a\.co)$/i.test(new URL(url).hostname);
