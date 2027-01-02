"use client";
import { useState } from "react";
import { api } from "./client";

export function ApproveAi({ given, name, host, familiar, email }: { given: Record<string, string>; name: string; host: string; familiar: boolean; email: string }) {
  const [called, setCalled] = useState(name);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const answer = async (yes: boolean) => {
    setBusy(true);
    setError("");
    try {
      window.location.assign((await api<{ url: string }>("/api/ai", "POST", { ask: given, name: called, yes })).url);
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  };
  return (
    <main className="askpage">
      <section className="card stack">
        <h1>Let {name} work in your Social?</h1>
        <p className="muted">Signed in as {email}. It connects to {host}.</p>
        {!familiar && <p className="notice bad">Social doesn&apos;t recognise this app. Only continue if you started this yourself just now.</p>}
        <div><b>It can</b><ul><li>See your videos, links, posts and results</li><li>Add videos and links, and prepare or change drafts</li></ul></div>
        <div><b>It can&apos;t</b><ul><li>Post or schedule anything. Only you can approve a post.</li><li>See your passwords or connect accounts</li></ul></div>
        <label className="field"><span>What do you call this AI?</span><input value={called} maxLength={40} onChange={(e) => setCalled(e.target.value)} /></label>
        {error && <p className="error" role="alert">{error}</p>}
        <div className="between"><button className="btn" disabled={busy} onClick={() => void answer(false)}>Cancel</button><button className="btn primary" disabled={busy || !called.trim()} onClick={() => void answer(true)}>{busy ? "Connecting…" : "Connect"}</button></div>
      </section>
    </main>
  );
}
