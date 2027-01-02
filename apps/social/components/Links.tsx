"use client";
import { useCallback, useEffect, useState } from "react";
import { api, type Link, type Me, number } from "./client";

export function Links({ me, onChanged }: { me: Me; onChanged: () => Promise<unknown> }) {
  const [links, setLinks] = useState<Link[] | null>(null);
  const [add, setAdd] = useState({ name: "", url: "" });
  const [page, setPage] = useState(me.page);
  const [error, setError] = useState("");
  const [said, setSaid] = useState("");
  const load = useCallback(() => api<{ links: Link[] }>("/api/links").then((r) => setLinks(r.links), (e) => setError(e.message)), []);
  useEffect(() => void load(), [load]);
  const run = async (fn: () => Promise<unknown>, done = "") => {
    setError("");
    setSaid("");
    try {
      await fn();
      setSaid(done);
    } catch (e) {
      setError((e as Error).message);
    }
  };
  return (
    <div className="body narrow">
      <h1>Links</h1>
      {error && <p className="error" role="alert">{error}</p>}
      <form className="card form stack" onSubmit={(e) => { e.preventDefault(); void run(async () => { await api("/api/links", "POST", add); setAdd({ name: "", url: "" }); await load(); }); }}>
        <div className="row2">
          <label><span>Product or store</span><input required maxLength={80} value={add.name} onChange={(e) => setAdd({ ...add, name: e.target.value })} /></label>
          <label><span>Your affiliate link</span><input required type="url" placeholder="https://" value={add.url} onChange={(e) => setAdd({ ...add, url: e.target.value })} /></label>
        </div>
        <div className="actions"><button className="btn primary">Add link</button></div>
      </form>
      {links?.map((l) => (
        <div key={l.id} className="card between">
          <div style={{ minWidth: 0, flex: "1 1 260px" }}><b>{l.name}</b><div className="mono muted">{l.url}</div></div>
          <span className="small">{l.counted ? `${number(l.clicks)} clicks` : "Clicks are in Amazon's reports"}</span>
          <label className="check small" style={{ display: "flex" }}><input type="checkbox" checked={l.on_page} onChange={(e) => void run(async () => { await api(`/api/links/${l.id}`, "PATCH", { onPage: e.target.checked }); await load(); })} /><span>On my page</span></label>
          <button className="btn small" onClick={() => { if (confirm(`Remove ${l.name}? Posts that already use it keep working.`)) void run(async () => { await api(`/api/links/${l.id}`, "PATCH", { removed: true }); await load(); }); }}>Remove</button>
        </div>
      ))}
      {links && !links.length && <div className="empty">Add the affiliate links you share. Each post gets its own version, so you can see which one brought the clicks.</div>}
      <form className="card form stack" onSubmit={(e) => { e.preventDefault(); void run(async () => { await api("/api/settings", "POST", { what: "page", ...page }); await onChanged(); }, "Saved"); }}>
        <h2>My link page</h2>
        <p className="muted small">One page with all your links, for your Instagram and TikTok bio.</p>
        <label className="check"><input type="checkbox" checked={page.on} onChange={(e) => setPage({ ...page, on: e.target.checked })} /><span>Anyone can open my page</span></label>
        <div className="row2">
          <label><span>Page address</span><input value={page.slug} required={page.on} placeholder="your-name" maxLength={40} onChange={(e) => setPage({ ...page, slug: e.target.value })} /></label>
          <label><span>Name on the page</span><input value={page.title} maxLength={80} onChange={(e) => setPage({ ...page, title: e.target.value })} /></label>
        </div>
        <label><span>A line about you</span><input value={page.intro} maxLength={300} onChange={(e) => setPage({ ...page, intro: e.target.value })} /></label>
        <div className="between"><span>{me.page.url && <a className="mono" href={me.page.url} target="_blank" rel="noreferrer">{me.page.url}</a>}</span><span className="toolbar"><span className="ok" role="status">{said}</span><button className="btn primary">Save page</button></span></div>
      </form>
    </div>
  );
}
