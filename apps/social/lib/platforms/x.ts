import { open } from "node:fs/promises";
import { Busy, call, Rejected } from "./http";
import { type Adapter, made, num } from "./types";

const API = "https://api.x.com/2";
const CHUNK = 4 * 1024 ** 2;

export const x: Adapter = {
  async prepare(job) {
    const started = await call("X", `${API}/media/upload/initialize`, { token: job.token, json: { media_type: "video/mp4", total_bytes: job.media.bytes, media_category: "tweet_video" } });
    const id = started.data.data?.id;
    if (!/^\w+$/.test(String(id ?? ""))) throw new Rejected("X did not take the video");
    const file = await open(job.media.file);
    try {
      for (let at = 0, n = 0; at < job.media.bytes; at += CHUNK, n++) {
        const buf = Buffer.alloc(Math.min(CHUNK, job.media.bytes - at));
        const { bytesRead } = await file.read(buf, 0, buf.length, at);
        if (bytesRead !== buf.length) throw new Busy("The video could not be read");
        const multipart = new FormData();
        multipart.append("segment_index", String(n));
        multipart.append("media", new Blob([buf]), "video.mp4");
        await call("X", `${API}/media/upload/${id}/append`, { token: job.token, multipart, seconds: 300 });
      }
    } finally {
      await file.close();
    }
    await call("X", `${API}/media/upload/${id}/finalize`, { method: "POST", token: job.token });
    return String(id);
  },
  async prepared(job, ref) {
    const { data } = await call("X", `${API}/media/upload?${new URLSearchParams({ command: "STATUS", media_id: ref })}`, { token: job.token });
    const p = data.data?.processing_info;
    if (p?.state === "failed") throw new Rejected(`X could not use the video: ${p.error?.message || "no reason given"}`);
    return !p || p.state === "succeeded";
  },
  async publish(job, ref) {
    const { data } = await call("X", `${API}/tweets`, { token: job.token, json: { text: job.caption, media: { media_ids: [ref] }, ...(job.ad ? { paid_partnership: true } : {}) }, once: true });
    return made("X", data.data?.id);
  },
  async check(job, id) {
    const { data } = await call("X", `${API}/tweets/${id}`, { token: job.token });
    return data.data?.id ? { state: "live", url: `https://x.com/i/status/${id}` } : { state: "wait" };
  },
  async counts(job, id) {
    const { data } = await call("X", `${API}/tweets/${id}?tweet.fields=public_metrics`, { token: job.token });
    const m = data.data?.public_metrics;
    return { views: num(m?.impression_count), likes: num(m?.like_count), comments: num(m?.reply_count), shares: num(m?.retweet_count) };
  },
};
