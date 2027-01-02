import { createServer } from "node:http";
import { pathToFileURL } from "node:url";

/** @returns {{ server: import('node:http').Server, s: any }} */
export function fakePlatforms() {
  const s = { posts: [], calls: [], fail: {}, polls: {}, n: 1000, videos: {}, ai: [] };
  const id = () => String(7_000_000_000_000_000_000n + BigInt(++s.n));
  const read = async (req) => {
    const parts = [];
    for await (const c of req) parts.push(c);
    return Buffer.concat(parts);
  };
  const server = createServer(async (req, res) => {
    const self = `http://127.0.0.1:${server.address().port}`;
    const url = new URL(req.url, self);
    const [, host, ...rest] = url.pathname.split("/");
    const path = rest.join("/");
    const raw = await read(req);
    let body = {};
    try { body = JSON.parse(raw.toString()); } catch { body = Object.fromEntries(new URLSearchParams(raw.length < 20000 ? raw.toString() : "")); }
    const call = { method: req.method, host, path, query: Object.fromEntries(url.searchParams), headers: req.headers, body, bytes: raw.length };
    s.calls.push(call);
    const send = (status, data, headers = {}) => res.writeHead(status, { "content-type": "application/json", ...headers }).end(JSON.stringify(data));
    const key = Object.keys(s.fail).find((k) => `${req.method} ${host}/${path}`.includes(k));
    let drop = false;
    if (key && s.fail[key].length) {
      const f = s.fail[key].shift();
      if (f === "after") drop = true;
      else if (f) return send(f.status, f.body ?? {}, f.headers);
    }
    const ok = (data, headers, status = 200) => (drop ? res.destroy() : send(status, data, headers));
    const post = (platform, text, extra) => {
      const p = { id: id(), platform, text, ...extra };
      s.posts.push(p);
      return p.id;
    };
    const first = (k, times) => (s.polls[k] = (s.polls[k] ?? 0) + 1) <= times;
    const at = `${host}/${path}`;

    if (/dialog\/oauth|o\/oauth2\/v2\/auth$|v2\/auth\/authorize|i\/oauth2\/authorize/.test(at)) {
      const back = new URL(url.searchParams.get("redirect_uri"));
      back.searchParams.set("code", "one-time");
      back.searchParams.set("state", url.searchParams.get("state"));
      return res.writeHead(200, { "content-type": "text/html" }).end(`<title>Pretend sign-in</title><h1>Pretend ${host} sign-in</h1><p>This is a test page, not the real site.</p><a href="${back.toString().replace(/&/g, "&amp;")}">Allow</a>`);
    }
    if (host === "graph.facebook.com") {
      const p = path.replace(/^v[\d.]+\//, "");
      if (p === "oauth/access_token") return ok({ access_token: "meta-token", expires_in: 5184000 });
      if (p === "me/accounts") return ok({ data: [{ id: "101", name: "Glow Shop", access_token: "page-token", instagram_business_account: { id: "201", username: "glow.shop" } }] });
      if (p === "201/media" && req.method === "POST") { const c = id(); s.videos[c] = body; return ok({ id: c }); }
      if (p === "201/media") return ok({ data: s.posts.filter((x) => x.platform === "instagram").map((x) => ({ id: x.id, caption: x.text })) });
      if (p === "201/media_publish") { s.videos[body.creation_id].done = true; return ok({ id: post("instagram", s.videos[body.creation_id].caption, { paid: s.videos[body.creation_id].is_paid_partnership }) }); }
      if (p === "101/videos") return ok({ id: post("facebook", body.description) });
      if (/insights$/.test(p)) return ok({ data: [["views", 1240], ["likes", 88], ["comments", 9], ["shares", 14]].map(([name, value]) => ({ name, values: [{ value }] })) });
      if (s.videos[p]) return ok({ status_code: s.videos[p].done ? "PUBLISHED" : first(p, 1) ? "IN_PROGRESS" : "FINISHED" });
      const f = url.searchParams.get("fields") ?? "";
      if (f.startsWith("views")) return ok({ views: 530, likes: { summary: { total_count: 41 } }, comments: { summary: { total_count: 3 } } });
      return ok({ id: p, permalink: `https://www.instagram.com/reel/${p}/`, permalink_url: `/101/videos/${p}/`, status: { video_status: first(p, 1) ? "processing" : "ready" } });
    }
    if (at === "oauth2.googleapis.com/token") return ok({ access_token: "yt-token", refresh_token: "yt-refresh", expires_in: 3599 });
    if (host === "www.googleapis.com") {
      if (path.endsWith("channels")) return ok({ items: [{ id: "UC1", snippet: { title: "Glow Shop TV" } }] });
      if (path.startsWith("upload/") && req.method === "POST") { const u = `u${id()}`; s.videos[u] = body; return ok({}, { location: `https://www.googleapis.com/session/${u}` }); }
      if (path.startsWith("session/")) {
        const u = path.slice(8);
        if (req.headers["content-range"]?.startsWith("bytes */")) return s.videos[u].id ? ok({ id: s.videos[u].id }) : send(308, {});
        s.videos[u].id = `yt${s.n}`;
        post("youtube", s.videos[u].snippet.description, { title: s.videos[u].snippet.title, paid: s.videos[u].paidProductPlacementDetails.hasPaidProductPlacement, bytes: raw.length });
        return ok({ id: s.videos[u].id });
      }
      if (url.searchParams.get("part") === "statistics") return ok({ items: [{ statistics: { viewCount: "3110", likeCount: "207", commentCount: "31" } }] });
      return ok({ items: [{ status: { uploadStatus: first(url.searchParams.get("id"), 1) ? "uploaded" : "processed", privacyStatus: "public" } }] });
    }
    if (host === "open.tiktokapis.com") {
      if (path === "v2/oauth/token/") return ok({ access_token: "tt-token", refresh_token: "tt-refresh", open_id: "tt1", expires_in: 86400 });
      const env = (data) => ok({ data, error: { code: "ok", message: "" } });
      if (path.endsWith("creator_info/query/")) return env({ creator_username: "glowshop", creator_nickname: "Glow Shop", privacy_level_options: ["PUBLIC_TO_EVERYONE", "MUTUAL_FOLLOW_FRIENDS", "SELF_ONLY"], comment_disabled: false, duet_disabled: true, stitch_disabled: false, max_video_post_duration_sec: 600 });
      if (path.endsWith("video/init/")) { const v = `v_pub~${id()}`; s.videos[v] = { ...body, inbox: path.includes("inbox") }; return env({ publish_id: v, upload_url: `https://open-upload.tiktokapis.com/video/${encodeURIComponent(v)}` }); }
      if (path.endsWith("status/fetch/")) {
        const v = s.videos[body.publish_id];
        if (!v.sent) return env({ status: "PROCESSING_UPLOAD" });
        if (v.inbox) return env({ status: "SEND_TO_USER_INBOX" });
        if (first(body.publish_id, 1)) return env({ status: "PROCESSING_UPLOAD" });
        return drop ? res.destroy() : res.writeHead(200).end(`{"data":{"status":"PUBLISH_COMPLETE","publicaly_available_post_id":[${v.id}]},"error":{"code":"ok"}}`);
      }
      if (path.endsWith("video/query/")) return env({ videos: [{ id: body.filters.video_ids[0], view_count: 9800, like_count: 760, comment_count: 52, share_count: 133 }] });
    }
    if (host === "open-upload.tiktokapis.com") { const v = s.videos[decodeURIComponent(path.slice(6))]; v.sent = true; v.id = post("tiktok", v.post_info?.title, { info: v.post_info }); return ok({}, {}, 201); }
    if (host === "api.x.com") {
      if (path === "2/oauth2/token") return ok({ access_token: `x-token-${++s.n}`, refresh_token: `x-refresh-${s.n}`, expires_in: 7200 });
      if (path === "2/users/me") return ok({ data: { id: "x1", username: "glowshop" } });
      if (path.endsWith("initialize")) return ok({ data: { id: id() } });
      if (/append$|finalize$/.test(path)) return ok({ data: {} });
      if (path === "2/media/upload") return ok({ data: { processing_info: { state: first(url.searchParams.get("media_id"), 1) ? "in_progress" : "succeeded" } } });
      if (path === "2/tweets") return ok({ data: { id: post("x", body.text, { paid: body.paid_partnership }) } }, {}, 201);
      if (path.startsWith("2/tweets/")) return ok({ data: { id: path.slice(9), public_metrics: { impression_count: 410, like_count: 12, reply_count: 2, retweet_count: 4 } } });
    }
    if (at === "openrouter.ai/api/v1/key") return /good/.test(req.headers.authorization) ? ok({ data: {} }) : send(401, { error: { message: "bad key" } });
    if (path.endsWith("models")) return /good/.test(`${req.headers.authorization}${req.headers["x-api-key"]}`) ? ok({ data: [{ id: "model-small" }, { id: "model-large" }, { id: "text-embedding-1" }] }) : send(401, { error: { message: "bad key" } });
    const words = { instagram: "Three weeks with this serum and I keep reaching for it.\n\n#skincare #morningroutine #glow", facebook: "I've been testing a new serum in my morning routine. What do you all use?", youtube: "My honest morning routine with the serum I've been testing.", youtube_title: "My morning skincare routine with a new serum", tiktok: "POV: you finally found a serum you finish 🧴 #skincare #grwm #routine", x: "Finished a whole bottle of serum for the first time in my life. https://made-up.example" };
    if (path.endsWith("chat/completions")) {
      s.ai.push(body);
      if ("max_tokens" in body) return send(400, { error: { message: "Unsupported parameter: 'max_tokens' is not supported with this model. Use 'max_completion_tokens' instead." } });
      const message = body.tools ? { tool_calls: [{ id: "c1", type: "function", function: { name: body.tools[0].function.name, arguments: JSON.stringify(words) } }] } : { content: "ready" };
      return ok({ choices: [{ message, finish_reason: "stop" }] });
    }
    if (path === "v1/messages") {
      s.ai.push(body);
      if (!body.tools) return ok({ content: [{ type: "text", text: "ready" }] });
      return ok({ content: [{ type: "tool_use", name: body.tools[0].name, input: words }] });
    }
    send(404, { error: { message: `no fake for ${req.method} ${at}` } });
  });
  return { server, s };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { server, s } = fakePlatforms();
  const port = Number(process.env.PORT) || 3961;
  server.listen(port, "127.0.0.1", () => console.log(`Pretend platforms on http://127.0.0.1:${port}`));
  setInterval(() => console.log(`${s.posts.length} pretend posts`), 30_000);
}
