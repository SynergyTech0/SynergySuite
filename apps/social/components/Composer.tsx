"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { ArrowLeft, ExternalLink, Sparkles } from "lucide-react";
import type { Creator } from "@/lib/platforms/tiktok";
import type { Post, Target } from "@/lib/posts";
import { captionLength, type Options, RULES } from "@/lib/rules";
import { api, type Link, type Me, number, STATES, when } from "./client";

type Edit = { caption?: string; title?: string; options?: Options };
const localInput = (d: string) => {
  const t = new Date(d);
  return new Date(t.getTime() - t.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
};
const AUDIENCE: Record<string, string> = { PUBLIC_TO_EVERYONE: "Everyone", MUTUAL_FOLLOW_FRIENDS: "Friends", FOLLOWER_OF_CREATOR: "Followers", SELF_ONLY: "Only me" };

export function Composer({ me, start, onBack, onSaved }: { me: Me; start: Post; onBack: () => void; onSaved: (p: Post) => void }) {
  const [brief, setBrief] = useState(start.brief);
  const [edits, setEdits] = useState<Record<string, Edit>>({});
  const [links, setLinks] = useState<Link[]>([]);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [later, setLater] = useState(() => (start.state === "draft" && start.suggested_at && new Date(start.suggested_at).getTime() > Date.now() ? localInput(start.suggested_at) : ""));
  const [suggested] = useState(later);
  const [sure, setSure] = useState(false);
  const post = start;
  const draft = post.state === "draft";
  const latest = useRef({ edits, brief, post });
  latest.current = { edits, brief, post };
  const chain = useRef<Promise<unknown>>(Promise.resolve());

  useEffect(() => void api<{ links: Link[] }>("/api/links").then((r) => setLinks(r.links), () => undefined), []);

  const save = useCallback((patch: Record<string, unknown> = {}): Promise<Post> => {
    const next = chain.current.catch(() => undefined).then(async () => {
      const now = latest.current;
      const sent = now.edits;
      const targets = Object.entries(sent).map(([id, e]) => ({ id, ...e }));
      if (!targets.length && now.brief === now.post.brief && !Object.keys(patch).length) return now.post;
      const p = await api<Post>(`/api/posts/${now.post.id}`, "PATCH", { ...patch, targets, brief: now.brief });
      onSaved(p);
      latest.current.post = p;
      setEdits((cur) => Object.fromEntries(Object.entries(cur).filter(([id, e]) => e !== sent[id])));
      latest.current.edits = Object.fromEntries(Object.entries(latest.current.edits).filter(([id, e]) => e !== sent[id]));
      return p;
    });
    chain.current = next;
    return next;
  }, [onSaved]);

  const unsaved = draft && (Object.keys(edits).length > 0 || brief !== post.brief);
  useEffect(() => {
    if (!unsaved) return;
    const t = setTimeout(() => void save().catch((e) => setError(e.message)), 700);
    return () => clearTimeout(t);
  }, [unsaved, edits, brief, save]);

  useEffect(() => setSure(false), [post.version]);
  const seenBrief = useRef(post.brief);
  useEffect(() => {
    const was = seenBrief.current;
    seenBrief.current = post.brief;
    setBrief((cur) => (cur === was ? post.brief : cur));
  }, [post.brief]);

  const edit = (t: Target, e: Edit) => {
    setSure(false);
    setEdits((cur) => ({ ...cur, [t.id]: { ...cur[t.id], ...e } }));
  };
  const run = async (name: string, fn: () => Promise<unknown>) => {
    setBusy(name);
    setError("");
    try {
      await fn();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy("");
    }
  };
  const act = (body: Record<string, unknown>) => api<Post>(`/api/posts/${post.id}`, "POST", body).then(onSaved);
  const hasAi = me.ai.ownKey || me.ai.shared;
  const live = me.accounts.filter((a) => a.connected);
  const chosen = new Set(post.targets.map((t) => t.account_id));
  const reload = () => api<Post>(`/api/posts/${post.id}`).then(onSaved);

  return (
    <div className="body">
      <div className="between">
        <button className="btn ghost" onClick={() => void run("back", async () => { if (unsaved) await save(); onBack(); })}><ArrowLeft size={16} /> All posts</button>
        {draft && <span className="muted small" role="status">{unsaved ? "Saving…" : "Saved"}</span>}
      </div>
      <div className="compose">
        <div className="stack">
          {post.gone ? <div className="empty">The video file was cleared after it was posted.</div> : post.media_state === "ready" ? <video src={`/api/media/${post.media_id}`} poster={`/api/media/${post.media_id}?thumb`} controls playsInline preload="none" /> : <div className="empty">{post.media_state === "failed" ? post.media_error : "Preparing your video…"}</div>}
          <span className="muted small">{post.video}</span>
        </div>
        <div className="stack">
          {draft && post.prepared_by && <p className="notice" style={{ margin: 0 }}>{post.prepared_by} prepared this. Check the words, the link and the accounts before you approve it.{suggested && ` It suggests ${when(new Date(suggested).toISOString())}, filled in below.`}</p>}
          {draft && (
            <div className="form stack">
              <label><span>What is this video about?</span><textarea value={brief} maxLength={2000} placeholder="A few words for the AI to work from" onChange={(e) => { setSure(false); setBrief(e.target.value); }} /></label>
              <label><span>Affiliate link</span>
                <select value={post.link_id ?? ""} disabled={!!busy} onChange={(e) => void run("link", () => save({ linkId: e.target.value || null }))}>
                  <option value="">No link</option>
                  {links.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
                </select>
              </label>
              <label className="check"><input type="checkbox" checked={post.ad} disabled={!!post.link_id || !!busy} onChange={(e) => void run("ad", () => save({ ad: e.target.checked }))} /><span>This is an ad. {post.link_id ? "Posts with an affiliate link always are." : "I'm paid, gifted or earn from it."}</span></label>
              <div className="stack"><span className="muted small">Post to</span>
                <div className="chips">
                  {live.map((a) => <button key={a.id} className="toggle" disabled={!!busy} aria-pressed={chosen.has(a.id)} onClick={() => void run("accounts", () => save({ accountIds: chosen.has(a.id) ? [...chosen].filter((x) => x !== a.id) : [...chosen, a.id] }))}>{RULES[a.platform].name} · {a.handle}</button>)}
                  {!live.length && <span className="muted">No accounts connected yet.</span>}
                </div>
              </div>
              <div className="between">
                <button className="btn" disabled={!hasAi || !!busy || post.media_state !== "ready" || !post.targets.length} onClick={() => void run("write", async () => { await save(); await act({ action: "write" }); })}><Sparkles size={16} /> {busy === "write" ? "Writing…" : post.targets.some((t) => t.caption) ? "Write captions again" : "Write captions with AI"}</button>
                {!hasAi && <span className="muted small">Add your AI key under Accounts to use this.</span>}
              </div>
            </div>
          )}
          {error && <p className="error" role="alert">{error}</p>}
          {post.targets.map((t) => draft
            ? <Draft key={t.id} t={t} edit={edits[t.id]} ad={post.ad} link={post.link_name} page={me.page.on} onEdit={(e) => edit(t, e)} />
            : <Sent key={t.id} t={t} onSettle={(action) => void run("settle", async () => { await api(`/api/targets/${t.id}`, "POST", { action }); await reload(); })} busy={!!busy} />)}
          {draft ? (
            <div className="approve stack">
              {post.problems.length > 0 && !unsaved && <div className="notice"><b>Before you can post</b><ul>{post.problems.map((x) => <li key={x}>{x}</li>)}</ul></div>}
              <div className="form"><label><span>When (leave empty to post now)</span><input type="datetime-local" value={later} onChange={(e) => { setLater(e.target.value); setSure(false); }} /></label></div>
              {sure && <p role="status">This will go out to {post.targets.map((t) => `${RULES[t.platform].name} (${t.handle})`).join(", ")}{later ? ` on ${when(new Date(later).toISOString())}` : " now"}.</p>}
              <div className="between">
                <button className="btn" disabled={!!busy} onClick={() => { if (confirm("Delete this draft?")) void run("delete", async () => { await api(`/api/posts/${post.id}`, "DELETE"); onBack(); }); }}>Delete draft</button>
                {sure
                  ? <button className="btn primary" disabled={!!busy || unsaved || post.problems.length > 0} onClick={() => void run("approve", async () => { await act({ action: "approve", version: latest.current.post.version, when: later ? new Date(later).toISOString() : undefined }).catch(async (e) => { await reload().catch(() => undefined); throw e; }); setSure(false); })}>{later ? "Yes, schedule it" : "Yes, post it"}</button>
                  : <button className="btn primary" disabled={!!busy || unsaved || post.problems.length > 0} onClick={() => setSure(true)}>{later ? "Approve and schedule" : "Approve and post"}</button>}
              </div>
            </div>
          ) : post.targets.every((t) => t.state === "scheduled") && (
            <div className="between"><span>{post.scheduled_at && `Goes out ${when(post.scheduled_at)}`}</span><button className="btn" disabled={!!busy} onClick={() => void run("back", () => act({ action: "take-back" }))}>Take it back to change it</button></div>
          )}
        </div>
      </div>
    </div>
  );
}

function Draft({ t, edit, ad, link, page, onEdit }: { t: Target; edit?: Edit; ad: boolean; link: string | null; page: boolean; onEdit: (e: Edit) => void }) {
  const r = RULES[t.platform];
  const caption = edit?.caption ?? t.caption;
  const title = edit?.title ?? t.title;
  const options = edit?.options ?? t.options;
  const len = captionLength(t.platform, caption);
  return (
    <section className="card form stack">
      <div className="between"><h2>{r.name} <span className="muted small">{t.handle}</span></h2><span className={`count ${len > r.caption ? "over" : ""}`}>{len} / {r.caption}</span></div>
      {r.title > 0 && <label><span>Title</span><input value={title} maxLength={r.title} onChange={(e) => onEdit({ title: e.target.value })} /></label>}
      <label><span>{r.title ? "Description" : "Caption"}</span><textarea value={caption} onChange={(e) => onEdit({ caption: e.target.value })} /></label>
      {link && !r.clickable && <p className="muted small">Links in {r.name} captions can&apos;t be tapped. {page ? "Put your link page in your bio so people can find it." : "Turn on your link page under Links, then put it in your bio."}</p>}
      {t.platform === "x" && /https?:\/\//.test(caption) && <p className="muted small">X charges about $0.20 to post something with a link, and about $0.02 without one.</p>}
      {t.platform === "youtube" && <label><span>Is this video made for children?</span><select value={options.kids === undefined ? "" : String(options.kids)} onChange={(e) => onEdit({ options: { kids: e.target.value === "" ? undefined : e.target.value === "true" } })}><option value="">Choose</option><option value="false">No</option><option value="true">Yes</option></select></label>}
      {t.platform === "tiktok" && <TikTok accountId={t.account_id} o={options} ad={ad} onChange={(o) => onEdit({ options: { ...options, ...o } })} />}
    </section>
  );
}

function TikTok({ accountId, o, ad, onChange }: { accountId: string; o: Options; ad: boolean; onChange: (o: Options) => void }) {
  const [c, setC] = useState<Creator | null>(null);
  const [error, setError] = useState("");
  useEffect(() => void api<Creator>(`/api/accounts/${accountId}`).then(setC, (e) => setError(e.message)), [accountId]);
  if (error) return <p className="error">{error}</p>;
  if (!c) return <p className="muted small">Asking TikTok what this account can do…</p>;
  const inbox = o.mode === "inbox";
  return (
    <div className="stack">
      <label><span>How to send it</span><select value={o.mode ?? "direct"} onChange={(e) => onChange({ mode: e.target.value as "direct" | "inbox" })}><option value="direct">Post it for me as {c.nickname}</option><option value="inbox">Send a draft to my TikTok inbox</option></select></label>
      {inbox ? <p className="muted small">You finish it in TikTok. Choose this to add a TikTok Shop product or a sound. TikTok won&apos;t carry the caption over, so copy it from here.</p> : (
        <>
          <label><span>Who can see it</span><select value={o.privacy ?? ""} onChange={(e) => onChange({ privacy: e.target.value })}><option value="">Choose</option>{c.privacy.map((p) => <option key={p} value={p} disabled={ad && p === "SELF_ONLY"}>{AUDIENCE[p] ?? p}</option>)}</select></label>
          <div className="chips">
            {([["comment", "Allow comments", c.noComment], ["duet", "Allow duets", c.noDuet], ["stitch", "Allow stitches", c.noStitch]] as const).map(([k, name, off]) => <label key={k} className="check"><input type="checkbox" disabled={off} checked={!off && !!o[k]} onChange={(e) => onChange({ [k]: e.target.checked })} /><span>{name}</span></label>)}
          </div>
          {ad && <label><span>What is it promoting?</span><select value={o.own ? "own" : "brand"} onChange={(e) => onChange({ own: e.target.value === "own" })}><option value="brand">Another brand (labelled &quot;Paid partnership&quot;)</option><option value="own">My own business (labelled &quot;Promotional content&quot;)</option></select></label>}
          <p className="muted small">By posting, you agree to TikTok&apos;s {ad && !o.own && <><a href="https://www.tiktok.com/legal/page/global/bc-policy/en" target="_blank" rel="noreferrer">Branded Content Policy</a> and </>}<a href="https://www.tiktok.com/legal/page/global/music-usage-confirmation/en" target="_blank" rel="noreferrer">Music Usage Confirmation</a>.</p>
        </>
      )}
    </div>
  );
}

function Sent({ t, onSettle, busy }: { t: Target; onSettle: (action: "posted" | "retry") => void; busy: boolean }) {
  const [name, tone] = STATES[t.state];
  return (
    <section className="card stack">
      <div className="between"><h2>{RULES[t.platform].name} <span className="muted small">{t.handle}</span></h2><span className={`pill ${tone}`}>{name}</span></div>
      {t.title && <b>{t.title}</b>}
      <p style={{ whiteSpace: "pre-wrap", margin: 0, overflowWrap: "anywhere" }}>{t.caption}</p>
      {t.note && <p className={t.state === "failed" ? "error" : "muted small"}>{t.note}</p>}
      {t.state === "posted" && <p className="muted small" style={{ margin: 0 }}>{number(t.views)} views · {number(t.likes)} likes · {number(t.comments)} comments · {number(t.clicks)} link {t.clicks === 1 ? "click" : "clicks"}</p>}
      <div className="toolbar">
        {t.remote_url && <a className="btn small" href={t.remote_url} target="_blank" rel="noreferrer"><ExternalLink size={14} /> See it</a>}
        {t.state === "unsure" && <button className="btn small" disabled={busy} onClick={() => onSettle("posted")}>It&apos;s there</button>}
        {(t.state === "unsure" || t.state === "failed") && <button className="btn small" disabled={busy} onClick={() => onSettle("retry")}>{t.state === "unsure" ? "It's not there, post it" : "Try again"}</button>}
      </div>
    </section>
  );
}
