"use client";
import { useCallback, useEffect, useState } from "react";
import { BarChart3, Link2, Send, Settings } from "lucide-react";
import type { Post } from "@/lib/posts";
import { api, type Me } from "./client";
import { Composer } from "./Composer";
import { Links } from "./Links";
import { Posts } from "./Posts";
import { Results } from "./Results";
import { Setup } from "./Setup";

const TABS = [["posts", "Posts", Send], ["links", "Links", Link2], ["results", "Results", BarChart3], ["setup", "Accounts", Settings]] as const;
type Tab = (typeof TABS)[number][0];

export function SocialApp() {
  const [tab, setTab] = useState<Tab>("posts");
  const [me, setMe] = useState<Me | null>(null);
  const [posts, setPosts] = useState<Post[] | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const [error, setError] = useState("");

  const loadMe = useCallback(() => api<Me>("/api/me").then(setMe, (e) => setError(e.message)), []);
  const loadPosts = useCallback(() => api<{ posts: Post[] }>("/api/posts").then((r) => setPosts(r.posts), (e) => setError(e.message)), []);
  useEffect(() => {
    const wanted = new URLSearchParams(window.location.search).get("post");
    if (wanted) {
      setOpen(wanted);
      window.history.replaceState(null, "", window.location.pathname);
    }
    void loadMe();
    void loadPosts();
    const c = new BroadcastChannel("synergy-social");
    c.onmessage = () => void loadMe();
    return () => c.close();
  }, [loadMe, loadPosts]);

  const busy = posts?.some((p) => ["uploading", "processing"].includes(p.media_state) || p.targets.some((t) => ["scheduled", "preparing", "sending", "checking"].includes(t.state)));
  useEffect(() => {
    const t = setInterval(() => void loadPosts(), busy ? 4000 : 60_000);
    return () => clearInterval(t);
  }, [busy, loadPosts]);

  const go = (t: Tab) => {
    setTab(t);
    setOpen(null);
    setError("");
  };
  const current = posts?.find((p) => p.id === open);

  return (
    <div className="app">
      <nav className="nav" aria-label="Social">
        {TABS.map(([id, name, Icon]) => (
          <button key={id} className={`navitem ${tab === id ? "active" : ""}`} aria-current={tab === id ? "page" : undefined} onClick={() => go(id)}><Icon size={16} /> {name}</button>
        ))}
      </nav>
      <main className="main">
        {error && <p className="error pad" role="alert">{error}</p>}
        {me && posts ? (
          <>
            {tab === "posts" && !current && <Posts me={me} posts={posts} onOpen={setOpen} onChanged={loadPosts} onSetup={() => go("setup")} />}
            {tab === "posts" && current && <Composer key={current.id} me={me} start={current} onBack={() => { setOpen(null); void loadPosts(); }} onSaved={(p) => setPosts((all) => all!.map((x) => (x.id === p.id ? p : x)))} />}
            {tab === "links" && <Links me={me} onChanged={loadMe} />}
            {tab === "results" && <Results posts={posts} />}
            {tab === "setup" && <Setup me={me} onChanged={loadMe} />}
          </>
        ) : !error && <p className="muted pad">Loading…</p>}
      </main>
    </div>
  );
}
