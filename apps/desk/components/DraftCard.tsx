"use client";
import { PenLine, RefreshCw, TriangleAlert, X } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import type { Draft } from "@/lib/types";
import { api } from "./client";

/**
 * The assistant's suggested reply. "Use this draft" copies it into the reply box, where the agent
 * edits it and sends it as their own; nothing goes to the customer from here.
 */
export function DraftCard({ ticketId, version, onUse, onChanged, say }: {
  ticketId: number;
  /** Changes when the conversation does, so the card looks again. */
  version: number;
  onUse: (text: string) => void; onChanged: () => void; say: (t: string) => void;
}) {
  const [draft, setDraft] = useState<Draft | null>(null);
  const [available, setAvailable] = useState(false);
  const [copied, setCopied] = useState(false);

  const load = useCallback(async () => setDraft((await api<{ draft: Draft | null }>(`/api/tickets/${ticketId}/draft`)).draft), [ticketId]);
  useEffect(() => {
    setCopied(false);
    void load().catch(() => {});
  }, [load, version]);
  useEffect(() => void api<{ available: boolean }>("/api/assist").then((r) => setAvailable(r.available)).catch(() => {}), []);
  useEffect(() => {
    const t = window.setInterval(() => document.visibilityState === "visible" && void load().catch(() => {}), draft?.status === "writing" ? 3000 : 30000);
    return () => window.clearInterval(t);
  }, [draft?.status, load]);

  const again = async () => {
    try {
      setCopied(false);
      setDraft((await api<{ draft: Draft }>(`/api/tickets/${ticketId}/draft`, { method: "POST" })).draft);
    } catch (e) {
      say((e as Error).message);
    }
  };
  const dismiss = async () => {
    try {
      await api(`/api/tickets/${ticketId}/draft`, { method: "DELETE" });
      setDraft(null);
      onChanged();
    } catch (e) {
      say((e as Error).message);
    }
  };

  if (!draft) {
    return available ? <div className="draftask"><button className="btn ghost small" onClick={() => void again()}><PenLine size={14} /> Suggest a reply</button></div> : null;
  }
  if (draft.status === "writing") return <div className="draft" role="status"><span className="muted small">Writing a suggested reply…</span></div>;
  return (
    <section className="draft" aria-label="Suggested reply">
      <div className="msghead">
        <strong>{draft.body ? "Suggested reply" : "No suggested reply"}</strong>
        {draft.body && <span className="tag note">Not sent</span>}
        {draft.urgency === "urgent" && <span className="tag alert">Looks urgent</span>}
        <span className="grow" />
        <button className="iconbtn small" aria-label="Write a new suggestion" title="Write a new suggestion" onClick={() => void again()}><RefreshCw size={14} /></button>
        <button className="iconbtn small" aria-label="Dismiss the suggestion" title="Dismiss" onClick={() => void dismiss()}><X size={15} /></button>
      </div>
      {draft.warnings.map((w) => <p key={w} className="draftwarn small"><TriangleAlert size={14} /> {w}</p>)}
      {draft.note && <p className="muted small draftnote">{draft.note}</p>}
      {draft.body && !copied && (
        <>
          <div className="draftbody">{draft.body}</div>
          <div><button className="btn small primary" onClick={() => { onUse(draft.body); setCopied(true); }}>Use this draft</button></div>
        </>
      )}
      {copied && <p className="muted small draftnote">Copied to the reply box below. Check it, then send.</p>}
    </section>
  );
}
