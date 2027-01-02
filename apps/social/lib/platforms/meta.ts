import { call, Rejected, VideoFailed } from "./http";
import { type Adapter, made, num } from "./types";

export const GRAPH = "https://graph.facebook.com/v27.0";
const query = (path: string, params: Record<string, string>) => `${GRAPH}/${path}?${new URLSearchParams(params)}`;

export const instagram: Adapter = {
  async prepare(job) {
    const { data } = await call("Instagram", `${GRAPH}/${job.externalId}/media`, {
      token: job.token,
      json: { media_type: "REELS", video_url: job.media.url, caption: job.caption, share_to_feed: true, ...(job.ad ? { is_paid_partnership: true } : {}) },
    });
    if (!data.id) throw new Rejected("Instagram did not take the video");
    return String(data.id);
  },
  async prepared(job, ref) {
    const { data } = await call("Instagram", query(ref, { fields: "status_code,status" }), { token: job.token });
    if (data.status_code === "ERROR") throw new Rejected(`Instagram could not use the video: ${String(data.status || "no reason given").slice(0, 200)}`);
    if (data.status_code === "EXPIRED") throw new Rejected("Instagram took too long with the video. Try again.");
    return data.status_code === "FINISHED";
  },
  async publish(job, ref) {
    const { data } = await call("Instagram", `${GRAPH}/${job.externalId}/media_publish`, { token: job.token, json: { creation_id: ref }, once: true });
    return made("Instagram", data.id);
  },
  async recover(job, ref) {
    const { data } = await call("Instagram", query(ref, { fields: "status_code" }), { token: job.token });
    if (data.status_code === "FINISHED") return "again";
    if (data.status_code !== "PUBLISHED") return "unsure";
    const recent = await call("Instagram", query(`${job.externalId}/media`, { fields: "id,caption", limit: "10" }), { token: job.token });
    const found = (recent.data.data ?? []).find((m: { caption?: string }) => m.caption?.trim() === job.caption.trim());
    return found ? { posted: String(found.id) } : "unsure";
  },
  async check(job, id) {
    const { data } = await call("Instagram", query(id, { fields: "id,permalink" }), { token: job.token });
    return data.permalink ? { state: "live", url: data.permalink } : { state: "wait" };
  },
  async counts(job, id) {
    const { data } = await call("Instagram", query(`${id}/insights`, { metric: "views,likes,comments,shares" }), { token: job.token });
    const of = (name: string) => num((data.data ?? []).find((m: { name: string }) => m.name === name)?.values?.[0]?.value);
    return { views: of("views"), likes: of("likes"), comments: of("comments"), shares: of("shares") };
  },
};

export const facebook: Adapter = {
  async publish(job) {
    const { data } = await call("Facebook", `${GRAPH}/${job.externalId}/videos`, { token: job.token, json: { file_url: job.media.url, description: job.caption }, seconds: 600, once: true });
    return made("Facebook", data.id);
  },
  async check(job, id) {
    const { data } = await call("Facebook", query(id, { fields: "id,status,permalink_url" }), { token: job.token });
    const state = data.status?.video_status;
    if (state === "error") throw new VideoFailed("Facebook could not use the video");
    if (state && state !== "ready") return { state: "wait" };
    return { state: "live", url: data.permalink_url ? new URL(data.permalink_url, "https://www.facebook.com").toString() : `https://www.facebook.com/${id}` };
  },
  async counts(job, id) {
    const { data } = await call("Facebook", query(id, { fields: "views,likes.summary(true).limit(0),comments.summary(true).limit(0)" }), { token: job.token });
    return { views: num(data.views), likes: num(data.likes?.summary?.total_count), comments: num(data.comments?.summary?.total_count), shares: null };
  },
};
