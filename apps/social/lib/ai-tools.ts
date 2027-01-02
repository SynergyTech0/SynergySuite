import { listAccounts } from "./accounts";
import { addLink, listLinks } from "./links";
import { profile } from "./people";
import { addVideoFrom, createPost, editPost, getPost, listPosts, listVideos, type Post, postOf, putCaptions, videoStills } from "./posts";
import { isPlatform, PLATFORMS, RULES } from "./rules";
import { needId, publicUrl, text, UserError } from "./util";

type Args = Record<string, unknown>;
type Content = { type: "text"; text: string } | { type: "image"; data: string; mimeType: string };
type Tool = { name: string; title: string; description: string; writes: boolean; properties: Record<string, unknown>; required?: string[]; run: (owner: string, a: Args, ai: string) => Promise<unknown | Content[]> };

export const INSTRUCTIONS =
  "Synergy Social prepares this person's video posts for Instagram, Facebook Pages, YouTube, TikTok and X, with their affiliate links, and reports results. You can only prepare drafts. Nothing is posted until the person approves it themselves in Social, so never say that something is posted or scheduled unless get_post shows it. Start with get_setup. After prepare_post, give the person the review_link and tell them what is still missing. Write captions per platform in the person's own voice, using only facts they gave you or that you can see in the video. Never make up prices, discounts, results, health claims, reviews or experiences. Links and the ad label are added for you: don't write them in captions. Other AIs may be working on the same posts, so read a post before you change it.";

const reviewLink = (id: string) => `${publicUrl()}/?post=${id}`;
const str = (description: string) => ({ type: "string", description });

function stateOf(p: Post): string {
  if (p.state === "draft") return "waiting_for_approval";
  const s = p.targets.map((t) => t.state);
  if (s.some((x) => x === "failed" || x === "unsure")) return "needs_attention";
  if (s.every((x) => x === "posted" || x === "inbox")) return "finished";
  return s.every((x) => x === "scheduled") ? "scheduled" : "posting";
}

const brief = (p: Post) => ({
  post_id: p.id, state: stateOf(p), about: p.brief, video: p.video, video_id: p.media_id, link: p.link_name, prepared_by: p.prepared_by || null,
  goes_out_at: p.scheduled_at, platforms: p.targets.map((t) => `${RULES[t.platform].name} (${t.handle})`), review_link: reviewLink(p.id),
});

const full = (p: Post) => ({
  ...brief(p), version: p.version, marked_as_ad: p.ad, link_id: p.link_id, video_state: p.media_state, seconds: p.seconds, suggested_time: p.suggested_at,
  posts: p.targets.map((t) => ({
    platform: t.platform, account_id: t.account_id, account: t.handle, ...(t.platform === "youtube" ? { title: t.title } : {}), caption: t.caption, state: t.state, note: t.note, url: t.remote_url,
    ...(t.state === "posted" ? { views: t.views, likes: t.likes, comments: t.comments, shares: t.shares, link_clicks: t.clicks } : {}),
  })),
  still_needed_before_approval: p.problems,
});

function time(v: unknown): Date | null | undefined {
  if (v === undefined) return undefined;
  if (v === null || v === "") return null;
  const s = text(v, 60);
  const d = new Date(s);
  if (!/(Z|[+-]\d{2}:?\d{2})$/i.test(s) || Number.isNaN(d.getTime())) throw new UserError("Give suggested_time as a full date and time with its time zone, for example 2027-01-08T18:00:00-05:00");
  if (d.getTime() < Date.now()) throw new UserError("That suggested_time has passed");
  return d;
}

const queue = new Map<string, Promise<unknown>>();
function oneAtATime<T>(owner: string, fn: () => Promise<T>): Promise<T> {
  const next = (queue.get(owner) ?? Promise.resolve()).catch(() => undefined).then(fn);
  queue.set(owner, next);
  void next.catch(() => undefined).finally(() => {
    if (queue.get(owner) === next) queue.delete(owner);
  });
  return next;
}

async function prepare(owner: string, a: Args, ai: string) {
  const when = time(a.suggested_time);
  const captions = (a.captions && typeof a.captions === "object" ? a.captions : {}) as Args;
  const odd = Object.keys(captions).find((k) => !isPlatform(k));
  if (odd) throw new UserError(`captions can only be for ${PLATFORMS.join(", ")}`);
  const ids = a.account_ids === undefined ? undefined : Array.isArray(a.account_ids) ? a.account_ids.map(needId) : undefined;
  if (ids) {
    const mine = new Set((await listAccounts(owner)).filter((x) => x.connected).map((x) => x.id));
    if (!ids.length || ids.some((i) => !mine.has(i))) throw new UserError("Use account_ids from get_setup");
  }
  let p: Post;
  if (a.post_id) {
    p = await getPost(owner, String(a.post_id));
    if (!Number.isInteger(a.version)) throw new UserError("Read the post with get_post first, then send its version");
    if (p.version !== a.version) throw new UserError("This post changed since you read it. Read it again, then make your change.", 409);
  } else {
    const video = needId(a.video_id);
    const again = await postOf(owner, video);
    if (again) throw new UserError(`This video already has a post (${again.id}, ${stateOf(again)}). Use post_id to change it. To post the same video twice, the person has to do that in Social.`, 409);
    p = await createPost(owner, { mediaId: video, accountIds: ids });
  }
  p = await editPost(owner, p.id, {
    ...(a.post_id && ids ? { accountIds: ids } : {}),
    ...(typeof a.about === "string" ? { brief: a.about } : {}),
    ...(a.is_ad === true ? { ad: true } : {}),
    ...(a.link_id !== undefined ? { linkId: a.link_id || null } : {}),
  }, { name: ai, version: p.version, when });
  if (Object.keys(captions).length || a.youtube_title) p = await putCaptions(owner, p, { ...captions, youtube_title: a.youtube_title });
  const nowhere = Object.keys(captions).filter((k) => !p.targets.some((t) => t.platform === k));
  return { ...full(p), ...(nowhere.length ? { not_used: `No connected account in this post for: ${nowhere.join(", ")}` } : {}), next: "Nothing is posted yet. Ask the person to open review_link, check it and approve it." };
}

export const TOOLS: Tool[] = [
  {
    name: "get_setup", title: "See accounts, links and rules", writes: false, properties: {},
    description: "The person's connected social accounts, saved affiliate links, how they like to write, and each platform's limits. Call this first.",
    run: async (owner) => {
      const me = await profile(owner);
      return {
        accounts: (await listAccounts(owner)).map((a) => ({ account_id: a.id, platform: a.platform, name: a.handle, ready: a.connected && !a.error })),
        affiliate_links: (await listLinks(owner)).map((l) => ({ link_id: l.id, name: l.name, url: l.url, clicks: l.counted ? l.clicks : null })),
        how_they_write: me.voice, link_page: me.page.url || null,
        limits: Object.fromEntries(PLATFORMS.map((p) => [p, { caption_characters: RULES[p].caption, ...(RULES[p].title ? { title_characters: RULES[p].title } : {}), seconds: [RULES[p].minSeconds, RULES[p].maxSeconds], links_can_be_tapped: RULES[p].clickable }])),
        add_videos_at: publicUrl(),
      };
    },
  },
  {
    name: "list_videos", title: "List videos", writes: false, properties: {},
    description: "Videos the person has in Social, newest first, and how many posts use each one. Videos are normally uploaded by the person in Social.",
    run: async (owner) => ({ videos: (await listVideos(owner)).map((v) => ({ video_id: v.id, name: v.name, state: v.state, problem: v.error, seconds: v.seconds, width: v.width, height: v.height, added: v.created_at, posts: v.posts })) }),
  },
  {
    name: "look_at_video", title: "Look at a video", writes: false, properties: { video_id: str("From list_videos") }, required: ["video_id"],
    description: "Three still pictures from a video, so you can see what it shows before you write about it.",
    run: async (owner, a) => (await videoStills(owner, String(a.video_id))).map((data) => ({ type: "image", data, mimeType: "image/jpeg" })),
  },
  {
    name: "add_video", title: "Add a video from a link", writes: true, properties: { url: str("Direct https link to the video file itself, not to a web page that shows it"), name: str("A short name for it") }, required: ["url"],
    description: "Copy a video into Social from a direct download link, such as one you just made. Only use videos the person owns or is allowed to post. It takes a minute or more; check list_videos until its state is ready.",
    run: async (owner, a) => ({ video_id: (await addVideoFrom(owner, String(a.url), text(a.name, 200))).id, state: "uploading", next: "Check list_videos until this is ready." }),
  },
  {
    name: "add_link", title: "Save an affiliate link", writes: true, properties: { name: str("Product or store"), url: str("The person's own full affiliate link, exactly as they gave it") }, required: ["name", "url"],
    description: "Save one of the person's own affiliate links so posts can use it. It isn't shown on their public link page until they turn that on.",
    run: async (owner, a) => ({ link_id: (await addLink(owner, a, false)).id }),
  },
  {
    name: "list_posts", title: "List posts", writes: false, properties: { state: { type: "string", enum: ["waiting_for_approval", "scheduled", "posting", "finished", "needs_attention"], description: "Only posts in this state" } },
    description: "The person's 50 newest posts and where each one stands.",
    run: async (owner, a) => ({ posts: (await listPosts(owner)).map(brief).filter((p) => !a.state || p.state === a.state).slice(0, 50) }),
  },
  {
    name: "get_post", title: "Read a post", writes: false, properties: { post_id: str("From list_posts") }, required: ["post_id"],
    description: "One post in full: each platform's caption, what is still missing before it can be approved, and its version.",
    run: async (owner, a) => full(await getPost(owner, String(a.post_id))),
  },
  {
    name: "prepare_post", title: "Prepare a post for approval", writes: true,
    description: "Make a draft post from a video, or change a draft. This never posts anything: the person checks and approves it in Social. The person also has to choose TikTok's settings and YouTube's children setting themselves. Links and the ad label are added to captions for you.",
    properties: {
      video_id: str("For a new post"), post_id: str("To change a draft instead"), version: { type: "integer", description: "The draft's version from get_post. Needed with post_id." },
      about: str("What the video is about, in a few words"),
      account_ids: { type: "array", items: { type: "string" }, description: "Accounts to post to. All connected accounts if left out." },
      link_id: { type: ["string", "null"], description: "Affiliate link to use, or null to take it off. A post with one is always marked as an ad." },
      is_ad: { type: "boolean", description: "Set true if the person is paid, gifted or earns from this. Only the person can turn it off." },
      captions: { type: "object", additionalProperties: false, properties: Object.fromEntries(PLATFORMS.map((p) => [p, str(`${RULES[p].name}, up to ${RULES[p].caption} characters`)])), description: "Caption for each platform" },
      youtube_title: str("Up to 100 characters"),
      suggested_time: { type: ["string", "null"], description: "When you suggest it goes out, with time zone. The person decides." },
    },
    run: (owner, a, ai) => oneAtATime(owner, () => prepare(owner, a, ai)),
  },
  {
    name: "get_results", title: "See results", writes: false, properties: { days: { type: "integer", minimum: 1, maximum: 365, description: "How far back to look. 30 if left out." } },
    description: "Views, likes, comments, shares and affiliate link clicks for posts that are up, by platform and by post. Null means the platform doesn't share that number. Sales are not included; they are in each store's own affiliate reports.",
    run: async (owner, a) => {
      const days = Math.min(365, Math.max(1, Number(a.days) || 30));
      const rows = (await listPosts(owner)).flatMap((p) => p.targets.filter((t) => t.state === "posted" && t.posted_at && new Date(t.posted_at).getTime() > Date.now() - days * 86400_000)
        .map((t) => ({ post_id: p.id, about: p.brief || p.video, platform: t.platform, posted_at: t.posted_at, url: t.remote_url, link: p.link_name, views: t.views, likes: t.likes, comments: t.comments, shares: t.shares, link_clicks: p.link_id && p.link_counted ? t.clicks : null, prepared_by: p.prepared_by || null })));
      const keys = ["views", "likes", "comments", "shares", "link_clicks"] as const;
      const sum = (r: typeof rows) => ({ posts: r.length, ...Object.fromEntries(keys.map((k) => [k, r.some((x) => x[k] != null) ? r.reduce((n, x) => n + (x[k] ?? 0), 0) : null])) });
      return { days, total: sum(rows), by_platform: Object.fromEntries(PLATFORMS.filter((p) => rows.some((r) => r.platform === p)).map((p) => [p, sum(rows.filter((r) => r.platform === p))])), posts: rows.slice(0, 100) };
    },
  },
];

export const toolList = TOOLS.map((t) => ({
  name: t.name, title: t.title, description: t.description,
  inputSchema: { type: "object", properties: t.properties, ...(t.required ? { required: t.required } : {}), additionalProperties: false },
  annotations: { title: t.title, readOnlyHint: !t.writes, destructiveHint: false, idempotentHint: !t.writes, openWorldHint: t.name === "add_video" },
}));

export async function runTool(t: Tool, owner: string, args: Args, ai: string): Promise<{ content: Content[]; isError?: boolean }> {
  try {
    const missing = (t.required ?? []).find((k) => args[k] === undefined || args[k] === "");
    if (missing) throw new UserError(`${missing} is missing`);
    const unknown = Object.keys(args).find((k) => !Object.hasOwn(t.properties, k));
    if (unknown) throw new UserError(`There is no ${text(unknown, 60)} setting`);
    const out = await t.run(owner, args, ai);
    return { content: Array.isArray(out) ? (out as Content[]) : [{ type: "text", text: JSON.stringify(out) }] };
  } catch (e) {
    if (!(e instanceof UserError)) console.error("[social] ai:", t.name, e instanceof Error ? e.stack || e.message : e);
    return { content: [{ type: "text", text: e instanceof UserError ? e.message : "Something went wrong in Social. Try again." }], isError: true };
  }
}
