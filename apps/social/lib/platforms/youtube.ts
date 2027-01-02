import { Busy, call, place, Rejected, VideoFailed } from "./http";
import { type Adapter, made, num } from "./types";

const API = "https://www.googleapis.com";

export const youtube: Adapter = {
  async prepare(job) {
    const { headers } = await call("YouTube", `${API}/upload/youtube/v3/videos?uploadType=resumable&part=snippet,status,paidProductPlacementDetails`, {
      token: job.token,
      headers: { "x-upload-content-type": "video/mp4", "x-upload-content-length": String(job.media.bytes) },
      json: {
        snippet: { title: job.title, description: job.caption, categoryId: "22" },
        status: { privacyStatus: "public", selfDeclaredMadeForKids: job.options.kids === true },
        paidProductPlacementDetails: { hasPaidProductPlacement: job.ad },
      },
    });
    const at = headers.get("location");
    if (!at || !/^https:\/\/([a-z0-9-]+\.)*googleapis\.com\//.test(at)) throw new Rejected("YouTube did not say where to send the video");
    return at;
  },
  async publish(job, ref) {
    const { data } = await call("YouTube", ref, {
      method: "PUT",
      token: job.token,
      headers: { "content-type": "video/mp4", "content-length": String(job.media.bytes) },
      file: { path: job.media.file },
      seconds: 3600,
      once: true,
    });
    return made("YouTube", data.id);
  },
  async recover(job, ref) {
    const res = await fetch(place(ref), {
      method: "PUT",
      headers: { authorization: `Bearer ${job.token}`, "content-length": "0", "content-range": `bytes */${job.media.bytes}` },
      redirect: "manual",
      signal: AbortSignal.timeout(30_000),
    }).catch(() => null);
    if (!res) throw new Busy("YouTube did not answer");
    if (res.status === 308) return "again";
    if (res.status === 404 || res.status === 410) return "unsure";
    const data = (await res.json().catch(() => ({}))) as { id?: string };
    return res.ok && data.id ? { posted: data.id } : "unsure";
  },
  async check(job, id) {
    const { data } = await call("YouTube", `${API}/youtube/v3/videos?${new URLSearchParams({ part: "status", id })}`, { token: job.token });
    const s = data.items?.[0]?.status;
    if (!s) return { state: "wait" };
    if (s.uploadStatus === "failed" || s.uploadStatus === "rejected") throw new VideoFailed(`YouTube could not use the video: ${s.failureReason || s.rejectionReason || "no reason given"}`);
    if (s.uploadStatus !== "processed") return { state: "wait" };
    return { state: "live", url: `https://www.youtube.com/watch?v=${id}`, note: s.privacyStatus === "public" ? undefined : `YouTube made this ${s.privacyStatus}, so others can't see it yet. Change it in YouTube Studio.` };
  },
  async counts(job, id) {
    const { data } = await call("YouTube", `${API}/youtube/v3/videos?${new URLSearchParams({ part: "statistics", id })}`, { token: job.token });
    const s = data.items?.[0]?.statistics;
    return { views: num(s?.viewCount), likes: num(s?.likeCount), comments: num(s?.commentCount), shares: null };
  },
};
