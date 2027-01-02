"use client";
import { useState } from "react";
import { RULES } from "@/lib/rules";
import { api, type AppInfo, type Me, when } from "./client";

const WAITING: Record<string, string> = {
  meta: "Instagram and Facebook haven't approved this app yet. Only people added to it can connect, and only they can see the posts.",
  google: "Google hasn't approved this app yet. Only people added to it can connect, and they have to connect again every 7 days.",
  tiktok: "TikTok hasn't approved this app yet. Posts stay private, and only 5 people a day can post.",
};

export function Setup({ me, onChanged }: { me: Me; onChanged: () => Promise<unknown> }) {
  const [error, setError] = useState("");
  const run = async (fn: () => Promise<unknown>) => {
    setError("");
    try {
      await fn();
      await onChanged();
    } catch (e) {
      setError((e as Error).message);
    }
  };
  const connect = async (id: string) => {
    const w = window.open("about:blank", "_blank", "popup,width=620,height=760");
    setError("");
    try {
      const { url } = await api<{ url: string }>(`/api/connect/${id}`, "POST");
      if (w) w.location.href = url;
      else window.open(url, "_blank");
    } catch (e) {
      w?.close();
      setError((e as Error).message);
    }
  };
  return (
    <div className="body narrow">
      <h1>Accounts</h1>
      {error && <p className="error" role="alert">{error}</p>}
      <section className="card stack">
        <h2>My social accounts</h2>
        {me.accounts.filter((a) => a.connected).map((a) => (
          <div key={a.id} className="between">
            <span><b>{RULES[a.platform].name}</b> {a.handle}{a.error && <span className="error small"> Connect again: the sign-in ran out.</span>}</span>
            <button className="btn small" onClick={() => { if (confirm(`Disconnect ${a.handle}? Posts waiting to go there will stop.`)) void run(() => api(`/api/accounts/${a.id}`, "DELETE")); }}>Disconnect</button>
          </div>
        ))}
        <div className="chips">{me.apps.map((a) => <button key={a.id} className="btn" disabled={!a.ready} onClick={() => void connect(a.id)}>Connect {a.name}</button>)}</div>
        {me.apps.some((a) => !a.ready) && <p className="muted small">{me.apps.filter((a) => !a.ready).map((a) => a.name).join(", ")} can&apos;t be connected until {me.admin ? "you add the keys below" : "an admin sets it up"}.</p>}
        {me.apps.filter((a) => a.ready && !a.reviewed && WAITING[a.id]).map((a) => <p key={a.id} className="notice">{WAITING[a.id]}</p>)}
      </section>
      <Helpers me={me} run={run} />
      <Ai me={me} onChanged={onChanged} />
      <Voice me={me} />
      {me.admin && <section className="card stack"><h2>Platform keys</h2><p className="muted small">Only admins see this. Each platform gives you these when you register an app with it. Everyone then connects their own accounts.</p>{me.apps.map((a) => <Keys key={a.id} app={a} onChanged={onChanged} />)}</section>}
    </div>
  );
}

function Helpers({ me, run }: { me: Me; run: (fn: () => Promise<unknown>) => Promise<void> }) {
  const [copied, setCopied] = useState(false);
  return (
    <section className="card stack">
      <h2>My AIs</h2>
      <p className="muted small" style={{ margin: 0 }}>Connect the AI apps you already use, as many as you like. Ask any of them to get a post ready or tell you how your posts did. They can only make drafts. You approve every post here.</p>
      {me.ais.map((a) => (
        <div key={a.id} className="between">
          <span><b>{a.name}</b> <span className="muted small">{a.last_used ? `Last used ${when(a.last_used)}` : ""}</span></span>
          <button className="btn small" onClick={() => { if (confirm(`Disconnect ${a.name}? Its drafts stay.`)) void run(() => api(`/api/ai/${a.id}`, "DELETE")); }}>Disconnect</button>
        </div>
      ))}
      <div className="copyrow"><span className="mono">{me.connector}</span><button className="btn small" onClick={() => void navigator.clipboard.writeText(me.connector).then(() => setCopied(true), () => setCopied(false))}>{copied ? "Copied" : "Copy"}</button></div>
      <details>
        <summary>How to connect one</summary>
        <ol className="small">
          <li>In your AI app, find Connectors, and add a custom connector.</li>
          <li>Paste the address above. Leave the client ID and secret empty.</li>
          <li>Muse asks for a client ID. Type <b>muse</b> and leave the secret empty.</li>
          <li>Sign in when it sends you here, then press Connect.</li>
        </ol>
        <p className="muted small">Some AI apps only allow custom connectors on a paid plan.</p>
      </details>
    </section>
  );
}

function Ai({ me, onChanged }: { me: Me; onChanged: () => Promise<unknown> }) {
  const [provider, setProvider] = useState(me.ai.provider);
  const [key, setKey] = useState("");
  const [model, setModel] = useState(me.ai.model);
  const [models, setModels] = useState<string[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [said, setSaid] = useState("");
  const run = async (fn: () => Promise<string>) => {
    setBusy(true);
    setError("");
    setSaid("");
    try {
      setSaid(await fn());
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const post = <T,>(b: object) => api<T>("/api/settings", "POST", b);
  return (
    <section className="card form stack">
      <h2>AI for the Write captions button</h2>
      <p className="muted small">{me.ai.ownKey ? `Your captions are written by your own account: ${me.ai.model}.` : me.ai.shared ? "You're using the shared AI. Add your own key to use your account instead." : "Add a key from your own AI account to have captions written for you. You pay that company for what you use."}</p>
      <label><span>AI company</span><select value={provider} onChange={(e) => { setProvider(e.target.value); setModels(null); setModel(""); }}><option value="">Choose</option>{me.providers.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></label>
      {provider && <label><span>Your API key</span><input type="password" autoComplete="off" value={key} placeholder={me.ai.ownKey && me.ai.provider === provider ? "Saved. Paste a new one to change it." : ""} onChange={(e) => { setKey(e.target.value); setModels(null); }} /></label>}
      {models && <label><span>Model</span><select value={model} onChange={(e) => setModel(e.target.value)}><option value="">Choose</option>{models.map((m) => <option key={m}>{m}</option>)}</select></label>}
      {error && <p className="error" role="alert">{error}</p>}
      <div className="between">
        <span>{me.ai.ownKey && <button className="btn small" disabled={busy} onClick={() => void run(async () => { await post({ what: "ai" }); setProvider(""); setKey(""); setModels(null); await onChanged(); return "Key removed"; })}>Remove my key</button>}</span>
        <span className="toolbar"><span className="ok" role="status">{said}</span>
          {models
            ? <button className="btn primary" disabled={busy || !model} onClick={() => void run(async () => { await post({ what: "ai", provider, key, model }); setKey(""); setModels(null); await onChanged(); await post({ what: "ai-test" }); return "Saved and working"; })}>{busy ? "Checking…" : "Save"}</button>
            : <button className="btn primary" disabled={busy || !provider || (!key && !(me.ai.ownKey && me.ai.provider === provider))} onClick={() => void run(async () => { setModels((await post<{ models: string[] }>({ what: "models", provider, key })).models); return ""; })}>{busy ? "Checking…" : "Check key"}</button>}
        </span>
      </div>
    </section>
  );
}

function Voice({ me }: { me: Me }) {
  const [voice, setVoice] = useState(me.voice);
  const [said, setSaid] = useState("");
  return (
    <form className="card form stack" onSubmit={(e) => { e.preventDefault(); void api("/api/settings", "POST", { what: "voice", voice }).then(() => setSaid("Saved"), (x) => setSaid(x.message)); }}>
      <h2>How I write</h2>
      <label><span>Tell the AI how you sound</span><textarea value={voice} maxLength={1000} placeholder="Short and funny, lots of questions, never says 'game changer'" onChange={(e) => { setVoice(e.target.value); setSaid(""); }} /></label>
      <div className="actions"><span role="status">{said}</span><button className="btn primary">Save</button></div>
    </form>
  );
}

function Keys({ app, onChanged }: { app: AppInfo; onChanged: () => Promise<unknown> }) {
  const [f, setF] = useState({ clientId: app.clientId ?? "", secret: "", reviewed: app.reviewed });
  const [said, setSaid] = useState("");
  return (
    <details className="card">
      <summary>{app.name} <span className={`pill ${app.ready ? "good" : ""}`}>{app.ready ? "Added" : "Not added"}</span></summary>
      <form className="form stack" style={{ marginTop: 12 }} onSubmit={(e) => { e.preventDefault(); void api(`/api/apps/${app.id}`, "PUT", f).then(async () => { setF({ ...f, secret: "" }); setSaid("Saved"); await onChanged(); }, (x) => setSaid(x.message)); }}>
        <div><span className="muted small">Redirect address to give the platform</span><div className="mono">{app.callback}</div></div>
        <label><span>{app.idName}</span><input required autoComplete="off" value={f.clientId} onChange={(e) => setF({ ...f, clientId: e.target.value })} /></label>
        <label><span>{app.secretName}</span><input type="password" autoComplete="off" required={!app.ready} placeholder={app.ready ? "Saved. Paste a new one to change it." : ""} value={f.secret} onChange={(e) => setF({ ...f, secret: e.target.value })} /></label>
        <label className="check"><input type="checkbox" checked={f.reviewed} onChange={(e) => setF({ ...f, reviewed: e.target.checked })} /><span>The platform has approved this app for public posts</span></label>
        <div className="actions"><span role="status">{said}</span><button className="btn primary">Save</button></div>
      </form>
    </details>
  );
}
