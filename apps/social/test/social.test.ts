import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { fakePlatforms } from "./platforms.mjs";

const url = process.env.TEST_DATABASE_URL;
if (url) process.env.DATABASE_URL = url;
const dir = mkdtempSync(path.join(os.tmpdir(), "social-"));
process.env.SOCIAL_DIR = path.join(dir, "data");
process.env.SUITE_DOMAIN = "example.org";
process.env.SOCIAL_SECRET = "t".repeat(40);

const ann = "ann@example.com";
const bob = "bob@example.com";
const has = (() => { try { execFileSync(process.env.FFMPEG || "ffmpeg", ["-version"], { stdio: "ignore" }); return true; } catch { return false; } })();

describe.skipIf(!url || !has)("social", async () => {
  const { server, s } = fakePlatforms();
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  process.env.SOCIAL_TEST_PLATFORMS = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const { db, q } = await import("../lib/db");
  const A = await import("../lib/accounts");
  const P = await import("../lib/posts");
  const L = await import("../lib/links");
  const people = await import("../lib/people");
  const W = await import("../lib/worker");
  const secret = await import("../lib/secret");
  const store = await import("../lib/store");
  const AI = await import("../lib/ai-apps");
  const { serve } = await import("../lib/mcp");
  const { isPublicAddress } = await import("../lib/fetch-video");
  let video = "";

  const connect = async (who: string, g: "meta" | "google" | "tiktok" | "x") => {
    const state = new URL(await A.startConnect(who, g)).searchParams.get("state")!;
    return A.finishConnect(who, g, new URLSearchParams({ state, code: "c" }));
  };
  const settleAll = async () => {
    for (let i = 0; i < 60; i++) {
      await q("UPDATE targets SET next_at = now() - interval '1 second' WHERE state IN ('scheduled','preparing','sending','checking')");
      if (!(await W.postNext())) return;
    }
    throw new Error("never settled");
  };
  const only = async (platform: string, over: Record<string, unknown> = {}) => {
    const acct = (await A.listAccounts(ann)).find((a) => a.platform === platform)!;
    const p = await P.createPost(ann, { mediaId: video, accountIds: [acct.id] });
    return P.editPost(ann, p.id, { targets: [{ id: p.targets[0].id, caption: "Hello", title: "Title", options: platform === "youtube" ? { kids: false } : { privacy: "PUBLIC_TO_EVERYONE" }, ...over }] });
  };
  const go = async (p: { id: string; version: number }) => { await P.approve(ann, p.id, { version: p.version }); await settleAll(); return P.getPost(ann, p.id); };

  beforeAll(async () => {
    await q("TRUNCATE people, platform_apps, oauth_states, accounts, media, links, posts, targets, clicks, metrics, ai_clients, ai_apps, ai_tokens CASCADE");
    const clip = path.join(dir, "clip.webm");
    execFileSync(process.env.FFMPEG || "ffmpeg", ["-v", "error", "-y", "-f", "lavfi", "-i", "testsrc=size=270x481:rate=15:duration=4", "-c:v", "libvpx", "-deadline", "realtime", clip]);
    video = (await P.addVideo(ann, "clip.webm", new Blob([readFileSync(clip)]).stream())).id;
    expect(await W.prepareNext()).toBe(true);
    for (const g of ["meta", "google", "tiktok", "x"] as const) {
      await A.savePlatformApp("admin@example.com", g, { clientId: "cid", secret: "very-secret-value" });
      await connect(ann, g);
    }
  }, 60_000);
  beforeEach(() => { s.fail = {}; s.posts.length = 0; s.calls.length = 0; });
  afterAll(async () => { server.close(); await db().pool.end(); rmSync(dir, { recursive: true, force: true }); });

  it("turns any video into one every platform takes", async () => {
    const v = await store.probe(store.fileOf(video, "mp4"));
    expect([v.video, v.audio, v.pixels, v.width % 2, v.height % 2]).toEqual(["h264", "aac", "yuv420p", 0, 0]);
    expect(v.seconds).toBeGreaterThan(3.5);
  });
  it("turns away files that are not videos", async () => {
    const { id } = await P.addVideo(ann, "x.m3u8", new Blob(["#EXTM3U\n#EXTINF:1,\nfile:///etc/passwd\n"]).stream());
    await W.prepareNext();
    const [m] = await q<{ state: string }>("SELECT state FROM media WHERE id = $1", [id]);
    expect(m.state).toBe("failed");
  });

  it("connects every account and keeps the tokens sealed", async () => {
    expect((await A.listAccounts(ann)).map((a) => `${a.platform}:${a.handle}`)).toEqual(["facebook:Glow Shop", "instagram:glow.shop", "tiktok:glowshop", "x:glowshop", "youtube:Glow Shop TV"]);
    const raw = JSON.stringify([await q("SELECT * FROM accounts"), await q("SELECT * FROM platform_apps")]);
    expect(raw).not.toMatch(/page-token|yt-token|tt-token|x-token|very-secret/);
    expect(JSON.stringify([await A.listAccounts(ann), await A.platformApps()])).not.toMatch(/enc:v1|secret-value/);
  });
  it("refuses a sign-in that someone else started, or one used twice", async () => {
    const state = new URL(await A.startConnect(ann, "x")).searchParams.get("state")!;
    const p = new URLSearchParams({ state, code: "c" });
    await expect(A.finishConnect(bob, "x", p)).rejects.toThrow(/wasn't started here/);
    await A.finishConnect(ann, "x", p);
    await expect(A.finishConnect(ann, "x", p)).rejects.toThrow(/wasn't started here/);
  });

  it("writes captions, labels the ad, adds each platform's own link, and posts after approval", async () => {
    await people.savePage(ann, { on: true, slug: "ann-picks", title: "Ann's picks" });
    await people.saveAi(ann, { provider: "anthropic", model: "model-small", key: "good-key" });
    const { id: linkId } = await L.addLink(ann, { name: "Glow serum", url: "https://store.example.com/serum?ref=ann" });
    let p = await P.createPost(ann, { mediaId: video });
    expect(p.targets).toHaveLength(5);
    p = await P.editPost(ann, p.id, { brief: "New serum", linkId });
    expect(p.ad).toBe(true);
    p = await P.writeCaptions(ann, p.id);
    expect(s.ai.at(-1)!.messages[0].content.filter((c: { type: string }) => c.type === "image")).toHaveLength(3);
    for (const t of p.targets) {
      expect(t.caption.startsWith("#ad ")).toBe(true);
      expect(t.caption).not.toContain("made-up.example");
      if (["facebook", "youtube", "x"].includes(t.platform)) expect(t.caption).toContain(`https://social.example.org/go/${t.code}`);
      else expect(t.caption).toContain("link in bio");
    }
    await expect(P.approve(ann, p.id, { version: p.version })).rejects.toThrow(/choose who can see it/);
    p = await P.editPost(ann, p.id, { targets: p.targets.flatMap((t): { id: string; options: object }[] => (t.platform === "tiktok" ? [{ id: t.id, options: { privacy: "PUBLIC_TO_EVERYONE", comment: true } }] : t.platform === "youtube" ? [{ id: t.id, options: { kids: false } }] : [])) });
    expect(p.problems).toEqual([]);
    await settleAll();
    expect(s.posts).toHaveLength(0);
    const done = await go(p);
    expect(done.targets.map((t) => [t.platform, t.state])).toEqual([["facebook", "posted"], ["instagram", "posted"], ["tiktok", "posted"], ["x", "posted"], ["youtube", "posted"]]);
    expect(s.posts).toHaveLength(5);
    for (const t of done.targets) {
      expect(s.posts.find((x: { platform: string }) => x.platform === t.platform)!.text).toBe(t.caption);
      expect(t.remote_url).toMatch(/^https:/);
    }
    const of = (n: string) => s.posts.find((x: { platform: string }) => x.platform === n)!;
    expect([of("instagram").paid, of("x").paid, of("youtube").paid]).toEqual([true, true, true]);
    expect(of("tiktok").info).toMatchObject({ brand_content_toggle: true, brand_organic_toggle: false, disable_comment: false, disable_duet: true, disable_stitch: true });
    const tt = done.targets.find((t) => t.platform === "tiktok")!;
    expect(tt.remote_url).toBe(`https://www.tiktok.com/@glowshop/video/${of("tiktok").id}`);

    const fb = done.targets.find((t) => t.platform === "facebook")!;
    expect(await L.follow(fb.code, "Mozilla/5.0 (iPhone)", false)).toBe("https://store.example.com/serum?ref=ann");
    await L.follow(fb.code, "facebookexternalhit/1.1", false);
    await L.editLink(ann, linkId, { removed: true });
    expect(await L.follow(fb.code, "Mozilla/5.0 (iPhone)", false)).toContain("store.example.com");
    expect(await W.measure()).toBe(5);
    const seen = await P.getPost(ann, p.id);
    expect(seen.targets.map((t) => [t.platform, t.views, t.likes, t.comments, t.shares, t.clicks])).toEqual([
      ["facebook", 530, 41, 3, null, 2], ["instagram", 1240, 88, 9, 14, 0], ["tiktok", 9800, 760, 52, 133, 0], ["x", 410, 12, 2, 4, 0], ["youtube", 3110, 207, 31, null, 0]]);
  }, 30_000);

  it("waits for the chosen time, and can be taken back before then", async () => {
    let p = await only("x");
    p = await P.approve(ann, p.id, { version: p.version, when: new Date(Date.now() + 3600_000).toISOString() });
    expect(await W.postNext()).toBe(false);
    await expect(P.editPost(ann, p.id, { brief: "x" })).rejects.toThrow(/already approved/);
    p = await P.takeBack(ann, p.id);
    expect(p.state).toBe("draft");
    expect(await W.postNext()).toBe(false);
    expect(s.posts).toHaveLength(0);
  });
  it("only posts the exact version that was looked at", async () => {
    const p = await only("x");
    await P.editPost(ann, p.id, { targets: [{ id: p.targets[0].id, caption: "Different" }] });
    await expect(P.approve(ann, p.id, { version: p.version })).rejects.toThrow(/changed since/);
  });
  it("keeps people out of each other's posts, links and videos", async () => {
    const p = await only("x");
    await expect(P.getPost(bob, p.id)).rejects.toThrow(/Not found/);
    await expect(P.approve(bob, p.id, { version: p.version })).rejects.toThrow(/Not found/);
    await expect(P.createPost(bob, { mediaId: video })).rejects.toThrow(/Not found/);
    await expect(A.tiktokCreator(bob, (await A.listAccounts(ann)).find((a) => a.platform === "tiktok")!.id)).rejects.toThrow(/Not found/);
    expect(await L.listLinks(bob)).toEqual([]);
  });

  it.each(["facebook", "x"])("never posts twice when %s goes quiet after posting", async (platform) => {
    s.fail[platform === "x" ? "POST api.x.com/2/tweets" : "/101/videos"] = ["after"];
    const p = await go(await only(platform));
    expect(p.targets[0].state).toBe("unsure");
    expect(s.posts).toHaveLength(1);
    await P.settle(ann, p.targets[0].id, "posted");
    expect((await P.getPost(ann, p.id)).targets[0].state).toBe("posted");
  });
  it.each([["instagram", "media_publish"], ["youtube", "PUT www.googleapis.com/session"], ["tiktok", "open-upload"]])("finds the post when %s goes quiet after posting", async (platform, at) => {
    s.fail[at] = ["after"];
    const p = await go(await only(platform, { caption: `Hello ${platform} again` }));
    expect(p.targets[0].state).toBe("posted");
    expect(s.posts).toHaveLength(1);
  });
  it("waits when told to slow down, then posts once", async () => {
    s.fail["POST api.x.com/2/tweets"] = [{ status: 429, headers: { "retry-after": "60" } }];
    const p = await only("x");
    await P.approve(ann, p.id, { version: p.version });
    await q("UPDATE targets SET next_at = now() - interval '1 second' WHERE post_id = $1", [p.id]);
    while ((await P.getPost(ann, p.id)).targets[0].note !== "X says to slow down") { await q("UPDATE targets SET next_at = now() - interval '1 second' WHERE post_id = $1", [p.id]); await W.postNext(); }
    const [t] = await q<{ wait: number }>("SELECT extract(epoch FROM next_at - now())::float8 AS wait FROM targets WHERE post_id = $1", [p.id]);
    expect(t.wait).toBeGreaterThan(50);
    await settleAll();
    expect(s.posts).toHaveLength(1);
  });
  it("one platform saying no does not stop the others, and can be tried again", async () => {
    s.fail["POST api.x.com/2/tweets"] = [{ status: 403, body: { detail: "You already said that" } }];
    const accts = (await A.listAccounts(ann)).filter((a) => ["x", "facebook"].includes(a.platform)).map((a) => a.id);
    let p = await P.createPost(ann, { mediaId: video, accountIds: accts });
    p = await go(await P.editPost(ann, p.id, { targets: p.targets.map((t) => ({ id: t.id, caption: "Hi" })) }));
    expect(p.targets.map((t) => t.state)).toEqual(["posted", "failed"]);
    expect(p.targets[1].note).toBe("X refused it: You already said that");
    await expect(P.settle(ann, p.targets[0].id, "retry")).rejects.toThrow();
    await P.settle(ann, p.targets[1].id, "retry");
    await settleAll();
    expect(s.posts.map((x: { platform: string }) => x.platform)).toEqual(["facebook", "x"]);
  });
  it("does not start a post twice when two workers run at once", async () => {
    const p = await only("facebook");
    await P.approve(ann, p.id, { version: p.version });
    await q("UPDATE targets SET next_at = now() - interval '1 second' WHERE post_id = $1", [p.id]);
    await Promise.all([W.postNext(), W.postNext(), W.postNext()]);
    await settleAll();
    expect(s.posts).toHaveLength(1);
  });
  it("leaves a TikTok draft in the inbox without claiming it is posted", async () => {
    const p = await go(await only("tiktok", { caption: "", options: { mode: "inbox" } }));
    expect(p.targets[0].state).toBe("inbox");
    expect(p.targets[0].posted_at).toBeNull();
  });
  it("renews an old X sign-in once and saves the new one", async () => {
    await q("UPDATE accounts SET expires_at = now() WHERE platform = 'x'");
    const id = (await A.listAccounts(ann)).find((a) => a.platform === "x")!.id;
    const all = await Promise.all([A.freshToken(id), A.freshToken(id), A.freshToken(id)]);
    expect(new Set(all.map((a) => a.token)).size).toBe(1);
    expect(s.calls.filter((c: { path: string }) => c.path === "2/oauth2/token")).toHaveLength(1);
  });

  it("uses each person's own AI key and never shows it", async () => {
    await expect(people.saveAi(bob, { provider: "openai", model: "model-small", key: "wrong" })).rejects.toThrow(/didn't accept that key/);
    await people.saveAi(bob, { provider: "openai", model: "model-large", key: "good-bob" });
    expect(await people.aiModels("openai", "good-bob")).toEqual(["model-small", "model-large"]);
    const shown = JSON.stringify(await people.profile(bob));
    expect(shown).toContain('"ownKey":true');
    expect(shown + JSON.stringify(await q("SELECT * FROM people"))).not.toContain("good-bob");
    expect((await people.aiFor(bob)).config).toMatchObject({ model: "model-large", apiKey: "good-bob" });
    await expect(people.keyFor(bob, "xai", "")).rejects.toThrow(/Paste your key/);
    await people.saveAi(bob, {});
    expect((await people.aiFor(bob)).config).toBeUndefined();
  });
  it.each(["openai", "google", "xai", "openrouter"])("writes captions with a person's own %s key", async (provider) => {
    await people.saveAi(ann, { provider, model: "model-large", key: "good-key" });
    expect((await P.testAi(ann)).trim()).toBe("ready");
    const p = await P.writeCaptions(ann, (await only("x")).id);
    expect(p.targets[0].caption).toContain("Finished a whole bottle of serum");
    expect(s.ai.at(-1)!.model).toBe("model-large");
    await people.saveAi(ann, { provider: "anthropic", model: "model-small", key: "good-key" });
  });
  it("shows only links meant for the public page", async () => {
    await L.addLink(ann, { name: "Hat", url: "https://www.amazon.com/dp/1?tag=ann" });
    const hidden = await L.addLink(ann, { name: "Secret", url: "https://store.example.com/2" });
    await L.editLink(ann, hidden.id, { onPage: false });
    const page = await people.publicPage("ann-picks");
    expect(page!.links.map((l) => [l.name, l.url])).toEqual([["Hat", "https://www.amazon.com/dp/1?tag=ann"]]);
    expect(JSON.stringify(page)).not.toContain(ann);
    await expect(L.addLink(ann, { name: "Bad", url: "javascript:alert(1)" })).rejects.toThrow(/full link/);
    await expect(people.savePage(bob, { on: true, slug: "ann-picks" })).rejects.toThrow(/already has/);
  });
  it("only opens a video with its own signed link, and serves parts of it", async () => {
    const link = new URL(secret.mediaLink(video));
    const ok = (e: string | null, sig: string | null, id = video) => secret.mediaLinkOk(id, e, sig);
    expect(ok(link.searchParams.get("e"), link.searchParams.get("s"))).toBe(true);
    expect(ok("9999999999", link.searchParams.get("s"))).toBe(false);
    expect(ok(link.searchParams.get("e"), link.searchParams.get("s"), ann)).toBe(false);
    const part = await store.videoResponse(new Request("http://x", { headers: { range: "bytes=0-9" } }), video);
    expect([part.status, (await part.arrayBuffer()).byteLength]).toEqual([206, 10]);
  });
  describe("a person's own AIs", () => {
    const here = "https://social.example.org";
    const verifier = "v".repeat(50);
    const challenge = createHash("sha256").update(verifier).digest("base64url");
    const askFor = (client: { client_id: string }, redirect: string, over: object = {}) => ({ client_id: client.client_id, redirect_uri: redirect, response_type: "code", code_challenge: challenge, code_challenge_method: "S256", state: "st", resource: `${here}/mcp`, ...over });
    const join = async (who: string, name: string) => {
      const redirect = "https://claude.ai/api/mcp/auth_callback";
      const c = await AI.register({ client_name: name, redirect_uris: [redirect] });
      const back = new URL(await AI.allow(who, askFor(c, redirect), name));
      expect([back.origin, back.searchParams.get("state"), back.searchParams.get("iss")]).toEqual(["https://claude.ai", "st", here]);
      const code = back.searchParams.get("code")!;
      return { client: c.client_id, code, redirect, ...(await AI.token({ grant_type: "authorization_code", code, client_id: c.client_id, code_verifier: verifier, redirect_uri: redirect, resource: `${here}/mcp` })) };
    };
    const rpc = async (access: string | null, method: string, params: object = {}, headers: Record<string, string> = {}) => {
      const r = await serve(new Request(`${here}/mcp`, { method: "POST", headers: { "content-type": "application/json", ...(access ? { authorization: `Bearer ${access}` } : {}), ...headers }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }) }));
      return { status: r.status, headers: r.headers, body: await r.json() };
    };
    const use = async (access: string, name: string, args: object = {}) => {
      const { body } = await rpc(access, "tools/call", { name, arguments: args });
      const said = body.result.content[0].text;
      return body.result.isError ? { error: said as string } : JSON.parse(said);
    };
    const freshVideo = async (who = ann) => (await q<{ id: string }>("INSERT INTO media (owner, name, state, seconds, bytes) VALUES ($1,'made.mp4','ready',10,1000) RETURNING id", [who]))[0].id;

    it("offers no way to approve, post or schedule", async () => {
      const a = await join(ann, "Claude");
      const { body } = await rpc(a.access_token, "tools/list");
      expect(body.result.tools.map((t: { name: string }) => t.name)).toEqual(["get_setup", "list_videos", "look_at_video", "add_video", "add_link", "list_posts", "get_post", "prepare_post", "get_results"]);
      expect((await rpc(a.access_token, "tools/call", { name: "approve" })).body.error.code).toBe(-32602);
    });
    it("only lets in an AI the person said yes to", async () => {
      const no = await rpc(null, "tools/list");
      expect([no.status, no.headers.get("www-authenticate")]).toEqual([401, `Bearer resource_metadata="${here}/.well-known/oauth-protected-resource/mcp", scope="social"`]);
      expect((await rpc(`sa_${"x".repeat(43)}`, "tools/list")).status).toBe(401);
      const a = await join(ann, "Grok");
      expect((await rpc(a.refresh_token, "tools/list")).status).toBe(401);
      expect((await rpc(a.access_token, "tools/list", {}, { origin: "http://evil.example" })).status).toBe(403);
      expect(JSON.stringify(await q("SELECT * FROM ai_tokens"))).not.toMatch(/s[ar]_/);
      await expect(AI.token({ grant_type: "authorization_code", code: a.code, client_id: a.client, code_verifier: verifier })).rejects.toThrow(/ended/);
      const grok = (await AI.listAis(ann)).find((x) => x.name === "Grok")!;
      await expect(AI.disconnectAi(bob, grok.id)).rejects.toThrow(/Not found/);
      await AI.disconnectAi(ann, grok.id);
      expect((await rpc(a.access_token, "tools/list")).status).toBe(401);
    });
    it("turns away unsafe or mismatched sign-ins", async () => {
      for (const bad of ["http://evil.example/cb", "javascript:alert(1)", "https://u:p@x.example/", "https://x.example/#a"]) await expect(AI.register({ redirect_uris: [bad] })).rejects.toThrow(/redirect address/);
      const c = await AI.register({ client_name: "X", redirect_uris: ["https://x.example/cb", "http://127.0.0.1:5000/cb"] });
      await expect(AI.readAsk(askFor(c, "https://x.example/other"))).rejects.toThrow(/didn't register/);
      await expect(AI.readAsk(askFor(c, "https://x.example/cb", { code_challenge_method: "plain" }))).rejects.toThrow(/safe way/);
      await expect(AI.readAsk(askFor(c, "https://x.example/cb", { resource: "https://other.example/mcp" }))).rejects.toThrow(/different service/);
      expect(await AI.readAsk(askFor(c, "https://x.example/cb"))).toMatchObject({ host: "x.example", familiar: false });
      expect(await AI.readAsk(askFor(c, "http://127.0.0.1:61234/cb"))).toMatchObject({ familiar: true });
      expect(await AI.readAsk(askFor({ client_id: "muse" }, "https://agent.meta.ai/api/hatch/oauth/callback"))).toMatchObject({ name: "Muse", familiar: true });
      const code = new URL(await AI.allow(ann, askFor(c, "https://x.example/cb"), "X")).searchParams.get("code")!;
      const f = { grant_type: "authorization_code", code, client_id: c.client_id, code_verifier: verifier };
      await expect(AI.token({ ...f, code_verifier: "w".repeat(50) })).rejects.toThrow();
      await expect(AI.token({ ...f, client_id: "muse" })).rejects.toThrow();
      const both = await Promise.allSettled([AI.token(f), AI.token(f)]);
      expect(both.filter((x) => x.status === "fulfilled")).toHaveLength(1);
    });
    it("keeps an AI signed in, and cuts it off if an old key is used again", async () => {
      const a = await join(ann, "ChatGPT");
      const again = { grant_type: "refresh_token", client_id: a.client, refresh_token: a.refresh_token };
      const b = await AI.token(again);
      const c = await AI.token(again);
      expect((await rpc(b.access_token, "tools/list")).status).toBe(200);
      expect((await rpc(c.access_token, "tools/list")).status).toBe(200);
      await q("UPDATE ai_tokens SET used_at = now() - interval '10 minutes' WHERE used_at IS NOT NULL");
      await expect(AI.token(again)).rejects.toThrow(/ended/);
      expect((await rpc(c.access_token, "tools/list")).status).toBe(401);
    });
    it("speaks the old and the new version of the connector standard", async () => {
      const { access_token: k } = await join(ann, "Gemini");
      expect((await rpc(k, "initialize", { protocolVersion: "2025-06-18" })).body.result.protocolVersion).toBe("2025-06-18");
      const v = "2026-07-28";
      const _meta = { "io.modelcontextprotocol/protocolVersion": v, "io.modelcontextprotocol/clientCapabilities": {} };
      const h = (method: string, name?: string) => ({ "mcp-protocol-version": v, "mcp-method": method, ...(name ? { "mcp-name": name } : {}) });
      expect((await rpc(k, "server/discover", { _meta }, h("server/discover"))).body.result).toMatchObject({ resultType: "complete", supportedVersions: expect.arrayContaining([v, "2025-11-25"]) });
      expect((await rpc(k, "tools/list", { _meta }, h("tools/list"))).body.result).toMatchObject({ resultType: "complete", cacheScope: "public" });
      expect((await rpc(k, "tools/call", { _meta, name: "list_posts" }, h("tools/call", "get_post"))).body.error.code).toBe(-32020);
      expect((await rpc(k, "nope", { _meta }, h("nope"))).status).toBe(404);
      expect((await rpc(k, "tools/list", { _meta: { ..._meta, "io.modelcontextprotocol/protocolVersion": "2099-01-01" } }, { "mcp-protocol-version": "2099-01-01" })).body.error).toMatchObject({ code: -32022, data: { requested: "2099-01-01" } });
    });
    it("prepares a draft the person still has to approve", async () => {
      const { access_token: k } = await join(ann, "Muse");
      const setup = await use(k, "get_setup");
      expect(setup.accounts).toHaveLength(5);
      const { link_id } = await use(k, "add_link", { name: "Lamp", url: "https://store.example.com/lamp?ref=ann" });
      expect((await people.publicPage("ann-picks"))!.links.map((l) => l.name)).not.toContain("Lamp");
      const video_id = await freshVideo();
      const suggested_time = new Date(Date.now() + 86400_000).toISOString();
      const p = await use(k, "prepare_post", { video_id, about: "Lamp", link_id, suggested_time, youtube_title: "My lamp", captions: { x: "So bright\u202e https://evil.example/x", instagram: "Look at this", youtube: "A lamp", tiktok: "Lamp time", facebook: "Hello" } });
      expect(p).toMatchObject({ state: "waiting_for_approval", prepared_by: "Muse", marked_as_ad: true, suggested_time, review_link: `${here}/?post=${p.post_id}` });
      const x = p.posts.find((t: { platform: string }) => t.platform === "x");
      expect(x.caption).toMatch(/^#ad So bright\n\nhttps:\/\/social\.example\.org\/go\/[a-z0-9]+$/);
      expect(p.still_needed_before_approval.join()).toMatch(/choose who can see it.*|made for children/);
      await settleAll();
      expect(s.posts).toHaveLength(0);
      expect((await P.getPost(ann, p.post_id)).state).toBe("draft");
      expect((await use(k, "prepare_post", { video_id })).error).toMatch(/already has a post/);
    });
    it("two AIs can't make two posts from one video or overwrite each other", async () => {
      const [a, b] = [await join(ann, "One"), await join(ann, "Two")];
      const video_id = await freshVideo();
      const made = await Promise.all([use(a.access_token, "prepare_post", { video_id }), use(b.access_token, "prepare_post", { video_id })]);
      expect(made.filter((m) => m.post_id)).toHaveLength(1);
      const { post_id, version } = made.find((m) => m.post_id)!;
      expect(await use(a.access_token, "prepare_post", { post_id, version, captions: { x: "Mine" } })).toMatchObject({ prepared_by: "One" });
      expect((await use(b.access_token, "prepare_post", { post_id, version, captions: { x: "No, mine" } })).error).toMatch(/changed since/);
      expect((await use(b.access_token, "prepare_post", { post_id, captions: { x: "No, mine" } })).error).toMatch(/send its version/);
    });
    it("can't touch an approved post, another person's things, or turn off an ad label", async () => {
      const { access_token: k } = await join(ann, "Helper");
      const other = await join(bob, "Helper");
      let p = await only("x");
      p = await P.editPost(ann, p.id, { ad: true, targets: [{ id: p.targets[0].id, caption: "#ad Hello" }] });
      expect(await use(k, "prepare_post", { post_id: p.id, version: p.version, is_ad: false })).toMatchObject({ marked_as_ad: true });
      p = await P.getPost(ann, p.id);
      for (const [tool, args] of [["get_post", { post_id: p.id }], ["prepare_post", { post_id: p.id, version: p.version }], ["prepare_post", { video_id: video }], ["look_at_video", { video_id: video }]] as const) expect((await use(other.access_token, tool, args)).error).toBe("Not found");
      expect((await use(other.access_token, "prepare_post", { video_id: await freshVideo(bob), account_ids: [p.targets[0].account_id] })).error).toMatch(/account_ids/);
      expect(await use(other.access_token, "list_posts")).toEqual({ posts: [] });
      await P.approve(ann, p.id, { version: p.version, when: new Date(Date.now() + 3600_000).toISOString() });
      expect((await use(k, "prepare_post", { post_id: p.id, version: p.version, captions: { x: "Changed" } })).error).toMatch(/already approved/);
      await P.takeBack(ann, p.id);
    });
    it("shows the video and the results", async () => {
      const { access_token: k } = await join(ann, "Eyes");
      const { body } = await rpc(k, "tools/call", { name: "look_at_video", arguments: { video_id: video } });
      expect(body.result.content.map((c: { type: string; mimeType: string }) => [c.type, c.mimeType])).toEqual(Array(3).fill(["image", "image/jpeg"]));
      const r = await use(k, "get_results", { days: 30 });
      expect(r.by_platform.tiktok).toMatchObject({ views: 9800, likes: 760 });
      expect(r.total.link_clicks).toBeGreaterThanOrEqual(2);
    });
    it("copies a video from a link, but never from a private network", async () => {
      const { access_token: k } = await join(ann, "Maker");
      for (const url of ["http://example.com/a.mp4", "https://127.0.0.1/a.mp4", "https://10.0.0.5/a.mp4", "https://[::1]/a.mp4", "https://[::ffff:7f00:1]/a.mp4", "https://localhost/a.mp4", "https://169.254.169.254/latest", "file:///etc/passwd"]) expect((await use(k, "add_video", { url })).error, url).toMatch(/direct https link|can't be reached/);
      expect(["8.8.8.8", "2606:4700::1111"].every(isPublicAddress)).toBe(true);
      expect(["100.64.1.1", "172.20.0.1", "fd00::1", "fe80::1", "64:ff9b::a00:1", "2002:a00:1::", "::"].some(isPublicAddress)).toBe(false);
      const files = http.createServer((_q, r) => r.end(readFileSync(path.join(dir, "clip.webm"))));
      await new Promise<void>((r) => files.listen(0, "127.0.0.1", r));
      const was = process.env.SOCIAL_TEST_PLATFORMS;
      process.env.SOCIAL_TEST_PLATFORMS = `http://127.0.0.1:${(files.address() as AddressInfo).port}`;
      const { video_id } = await use(k, "add_video", { url: `${process.env.SOCIAL_TEST_PLATFORMS}/new%20clip.webm` });
      process.env.SOCIAL_TEST_PLATFORMS = was;
      const row = async () => (await use(k, "list_videos")).videos.find((v: { video_id: string }) => v.video_id === video_id);
      await expect.poll(async () => (await row()).state).toBe("processing");
      while (await W.prepareNext());
      expect(await row()).toMatchObject({ state: "ready", name: "new clip.webm", posts: 0 });
      files.close();
    }, 20_000);
  });

  it("disconnecting stops waiting posts and forgets the sign-in", async () => {
    const p = await only("youtube");
    await P.approve(ann, p.id, { version: p.version, when: new Date(Date.now() + 3600_000).toISOString() });
    const a = (await A.listAccounts(ann)).find((x: { platform: string }) => x.platform === "youtube")!;
    await A.disconnect(ann, a.id);
    expect((await P.getPost(ann, p.id)).targets[0]).toMatchObject({ state: "failed", note: "The account was disconnected" });
    expect((await q("SELECT access_token, refresh_token FROM accounts WHERE id = $1", [a.id]))[0]).toEqual({ access_token: null, refresh_token: null });
  });
});
