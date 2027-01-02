"use client";
import { useState } from "react";
import type { Post, Target } from "@/lib/posts";
import { PLATFORMS, RULES } from "@/lib/rules";
import { number, when } from "./client";

const DAYS = [[7, "Last 7 days"], [30, "Last 30 days"], [0, "All time"]] as const;
const KEYS = ["views", "likes", "comments", "shares", "clicks"] as const;
const total = (rows: Target[], k: (typeof KEYS)[number]) => (rows.some((r) => r[k] != null) ? rows.reduce((n, r) => n + (r[k] ?? 0), 0) : null);

export function Results({ posts }: { posts: Post[] }) {
  const [days, setDays] = useState(30);
  const since = days ? Date.now() - days * 86400_000 : 0;
  const rows = posts.flatMap((p) => p.targets.filter((t) => t.state === "posted" && t.posted_at && new Date(t.posted_at).getTime() >= since).map((t) => ({ ...t, post: p })));
  const best = [...rows].sort((a, b) => b.clicks - a.clicks || (b.views ?? 0) - (a.views ?? 0));
  const cells = (r: Target[]) => KEYS.map((k) => <td key={k} className="num">{number(total(r, k))}</td>);
  const heads = <>{KEYS.map((k) => <th key={k} className="num">{k === "clicks" ? "Link clicks" : k}</th>)}</>;
  return (
    <div className="body">
      <div className="between"><h1>Results</h1><div className="chips">{DAYS.map(([d, name]) => <button key={d} className="toggle" aria-pressed={days === d} onClick={() => setDays(d)}>{name}</button>)}</div></div>
      {!rows.length ? <div className="empty">Numbers show up here a few hours after you post.</div> : (
        <>
          <div className="kpis">{KEYS.map((k) => <div key={k} className="kpi"><b>{number(total(rows, k))}</b><span>{k === "clicks" ? "Link clicks" : k[0].toUpperCase() + k.slice(1)}</span></div>)}</div>
          <h2>By platform</h2>
          <div className="scroll"><table className="grid"><thead><tr><th>Platform</th><th className="num">Posts</th>{heads}</tr></thead><tbody>
            {PLATFORMS.filter((p) => rows.some((r) => r.platform === p)).map((p) => { const mine = rows.filter((r) => r.platform === p); return <tr key={p}><td>{RULES[p].name}</td><td className="num">{mine.length}</td>{cells(mine)}</tr>; })}
          </tbody></table></div>
          <h2>Best posts</h2>
          <div className="scroll"><table className="grid"><thead><tr><th>Post</th><th>Where</th>{heads}</tr></thead><tbody>
            {best.slice(0, 50).map((r) => <tr key={r.id}><td>{r.remote_url ? <a href={r.remote_url} target="_blank" rel="noreferrer">{r.post.brief || r.title || r.post.video}</a> : r.post.brief || r.title || r.post.video}<div className="muted small">{when(r.posted_at!)}</div></td><td>{RULES[r.platform].name}</td>{cells([r])}</tr>)}
          </tbody></table></div>
          <p className="muted small">A dash means the platform doesn&apos;t share that number. Views are counted each platform&apos;s own way. Sales are in each store&apos;s affiliate reports.</p>
        </>
      )}
    </div>
  );
}
