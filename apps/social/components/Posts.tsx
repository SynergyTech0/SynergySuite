"use client";
import { useRef, useState } from "react";
import { Upload } from "lucide-react";
import type { Post } from "@/lib/posts";
import { RULES } from "@/lib/rules";
import { api, type Me, STATES, when } from "./client";

const size = (n: number) => `${Math.round(n / 1024 ** 2)} MB`;

export function Posts({ me, posts, onOpen, onChanged, onSetup }: { me: Me; posts: Post[]; onOpen: (id: string) => void; onChanged: () => Promise<unknown>; onSetup: () => void }) {
  const [sent, setSent] = useState<number | null>(null);
  const [error, setError] = useState("");
  const input = useRef<HTMLInputElement>(null);

  async function add(file?: File) {
    if (!file) return;
    setError("");
    if (file.size > me.maxBytes) return setError(`That video is ${size(file.size)}. The most you can send is ${size(me.maxBytes)}.`);
    setSent(0);
    try {
      const mediaId = await new Promise<string>((resolve, reject) => {
        const x = new XMLHttpRequest();
        x.open("POST", `/api/media?name=${encodeURIComponent(file.name)}`);
        x.responseType = "json";
        x.upload.onprogress = (e) => setSent(e.total ? e.loaded / e.total : 0);
        x.onload = () => (x.status === 200 ? resolve(x.response.id) : reject(new Error(x.response?.error || "The video didn't upload. Try again.")));
        x.onerror = () => reject(new Error("The connection dropped. Try again."));
        x.send(file);
      });
      const p = await api<Post>("/api/posts", "POST", { mediaId });
      await onChanged();
      onOpen(p.id);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setSent(null);
      if (input.current) input.current.value = "";
    }
  }

  return (
    <div className="body narrow">
      <div className="between">
        <h1>Posts</h1>
        <label className="btn primary filebtn">
          <Upload size={16} /> {sent === null ? "New post" : sent < 1 ? `Uploading ${Math.round(sent * 100)}%` : "Saving…"}
          <input ref={input} className="hide" type="file" accept="video/*,.mkv" disabled={sent !== null} onChange={(e) => void add(e.target.files?.[0])} />
        </label>
      </div>
      {sent !== null && <div className="progress" role="progressbar" aria-label="Upload" aria-valuenow={Math.round(sent * 100)} aria-valuemin={0} aria-valuemax={100}><i style={{ width: `${sent * 100}%` }} /></div>}
      {error && <p className="error" role="alert">{error}</p>}
      {!me.accounts.some((a) => a.connected) && <div className="notice between"><span>Connect at least one social account before you post.</span><button className="btn small" onClick={onSetup}>Connect</button></div>}
      {!posts.length && <div className="empty">Choose a video to make your first post. Nothing goes out until you approve it.</div>}
      {posts.map((p) => (
        <button key={p.id} className="postrow" onClick={() => onOpen(p.id)}>
          {p.media_state === "ready" ? <img className="thumb" src={`/api/media/${p.media_id}?thumb`} alt="" /> : <span className="thumb" />}
          <span className="what">
            <b>{p.brief || p.targets.find((t) => t.title)?.title || p.video}</b>
            <span className="muted small">{p.state === "draft" ? (p.media_state === "ready" ? "Draft" : p.media_state === "failed" ? "The video could not be used" : "Preparing the video…") : p.scheduled_at ? when(p.scheduled_at) : ""}</span>
            <span className="chips">
              {p.state === "draft" && p.prepared_by && <span className="pill info">Prepared by {p.prepared_by}</span>}
              {p.targets.map((t) => <span key={t.id} className={`pill ${STATES[t.state][1]}`}>{RULES[t.platform].name}{p.state === "draft" ? "" : `: ${STATES[t.state][0]}`}</span>)}
            </span>
          </span>
        </button>
      ))}
    </div>
  );
}
