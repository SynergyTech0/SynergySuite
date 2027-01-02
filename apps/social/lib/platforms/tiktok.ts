import { Busy, call, Rejected, VideoFailed } from "./http";
import { type Adapter, num } from "./types";

const API = "https://open.tiktokapis.com/v2";
const MB = 1024 ** 2;

export function chunks(bytes: number): { size: number; ranges: [number, number][] } {
  if (bytes <= 64 * MB) return { size: bytes, ranges: [[0, bytes - 1]] };
  const size = 10 * MB;
  const count = Math.floor(bytes / size);
  return { size, ranges: Array.from({ length: count }, (_, i) => [i * size, i === count - 1 ? bytes - 1 : (i + 1) * size - 1]) };
}

export type Creator = { username: string; nickname: string; privacy: string[]; noComment: boolean; noDuet: boolean; noStitch: boolean; maxSeconds: number };

export async function creator(token: string): Promise<Creator> {
  const { data } = await call("TikTok", `${API}/post/publish/creator_info/query/`, { method: "POST", token, json: {} });
  const d = data.data ?? {};
  return {
    username: String(d.creator_username ?? ""), nickname: String(d.creator_nickname ?? ""),
    privacy: Array.isArray(d.privacy_level_options) ? d.privacy_level_options.map(String) : [],
    noComment: !!d.comment_disabled, noDuet: !!d.duet_disabled, noStitch: !!d.stitch_disabled, maxSeconds: num(d.max_video_post_duration_sec) ?? 0,
  };
}

const inbox = (o: { mode?: string }) => o.mode === "inbox";

export const tiktok: Adapter = {
  async prepare(job) {
    const { size, ranges } = chunks(job.media.bytes);
    const source_info = { source: "FILE_UPLOAD", video_size: job.media.bytes, chunk_size: size, total_chunk_count: ranges.length };
    let post_info: Record<string, unknown> | undefined;
    if (!inbox(job.options)) {
      const c = await creator(job.token);
      if (!job.options.privacy || !c.privacy.includes(job.options.privacy)) throw new Rejected("TikTok no longer allows the audience you chose. Choose again.");
      if (c.maxSeconds && job.media.seconds > c.maxSeconds) throw new Rejected(`TikTok only lets this account post up to ${c.maxSeconds} seconds`);
      post_info = {
        title: job.caption, privacy_level: job.options.privacy,
        disable_comment: c.noComment || !job.options.comment, disable_duet: c.noDuet || !job.options.duet, disable_stitch: c.noStitch || !job.options.stitch,
        brand_content_toggle: job.ad && !job.options.own, brand_organic_toggle: job.ad && !!job.options.own,
      };
    }
    const { data } = await call("TikTok", `${API}/post/publish/${post_info ? "" : "inbox/"}video/init/`, { token: job.token, json: { ...(post_info ? { post_info } : {}), source_info } });
    const { publish_id, upload_url } = data.data ?? {};
    if (!publish_id || !/^https:\/\/([a-z0-9-]+\.)*tiktokapis\.com\//.test(upload_url)) throw new Rejected("TikTok did not say where to send the video");
    return JSON.stringify([publish_id, upload_url]);
  },
  async publish(job, ref) {
    const [id, url] = JSON.parse(ref) as [string, string];
    for (const [start, end] of chunks(job.media.bytes).ranges) {
      await call("TikTok", url, {
        method: "PUT", file: { path: job.media.file, start, end }, seconds: 1800, once: true,
        headers: { "content-type": "video/mp4", "content-length": String(end - start + 1), "content-range": `bytes ${start}-${end}/${job.media.bytes}` },
      });
    }
    return id;
  },
  async recover(job, ref) {
    const [publish_id] = JSON.parse(ref) as [string];
    const { data } = await call("TikTok", `${API}/post/publish/status/fetch/`, { token: job.token, json: { publish_id } });
    if (data.data?.status === "PROCESSING_UPLOAD") throw new Busy("TikTok is still taking in the video");
    return { posted: publish_id };
  },
  async check(job, id) {
    if (/^\d+$/.test(id)) return { state: "live", url: `https://www.tiktok.com/@${job.handle}/video/${id}` };
    const { data } = await call("TikTok", `${API}/post/publish/status/fetch/`, { token: job.token, json: { publish_id: id } });
    const d = data.data ?? {};
    if (d.status === "FAILED") throw new VideoFailed(`TikTok could not post it: ${String(d.fail_reason || "no reason given").replace(/_/g, " ")}`);
    if (d.status === "SEND_TO_USER_INBOX") return { state: "inbox" };
    if (d.status !== "PUBLISH_COMPLETE") return { state: "wait" };
    const post = d.publicaly_available_post_id?.[0];
    if (post) return { state: "live", id: String(post), url: `https://www.tiktok.com/@${job.handle}/video/${post}` };
    if (job.options.privacy === "PUBLIC_TO_EVERYONE") return { state: "live", url: `https://www.tiktok.com/@${job.handle}`, note: "TikTok has posted it and is still reviewing it." };
    return { state: "live", url: `https://www.tiktok.com/@${job.handle}` };
  },
  async counts(job, id) {
    if (!/^\d+$/.test(id)) return {};
    const { data } = await call("TikTok", `${API}/video/query/?fields=id,view_count,like_count,comment_count,share_count`, { token: job.token, json: { filters: { video_ids: [id] } } });
    const v = data.data?.videos?.[0];
    return { views: num(v?.view_count), likes: num(v?.like_count), comments: num(v?.comment_count), shares: num(v?.share_count) };
  },
};
