"use client";
import { useCallback, useEffect, useMemo, useState } from "react";
import { type Me, api } from "./client";
import type { Person } from "./MentionMenu";
import { PageEditor, type PageInfo } from "./PageEditor";

type CanvasPage = PageInfo & { source: string | null; main: boolean };

export type Conversation = {
  people: Person[];
  names: Map<string, string>;
  focus: string | null;
  comment: ((id: string, quote: string) => Promise<string | null>) | null;
  thread: (messageId: string) => void;
};

export function CanvasView({ id, me, collabUrl, chatUrl, comment }: { id: string; me: Me; collabUrl: string; chatUrl: string; comment: string | null }) {
  const [page, setPage] = useState<CanvasPage | null>(null);
  const [people, setPeople] = useState<Person[]>([]);
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    const p = await api<CanvasPage>(`/api/pages/${id}`);
    const w = await api<{ members: { email: string; name?: string | null }[] }>(`/api/workspaces/${p.workspace_id}`);
    setPeople(w.members.map((m) => ({ email: m.email, name: m.name || m.email })));
    setPage(p);
  }, [id]);
  useEffect(() => {
    load().catch((e) => setError((e as Error).message));
    const again = () => void (document.visibilityState === "visible" && load().catch(() => {}));
    document.addEventListener("visibilitychange", again);
    return () => document.removeEventListener("visibilitychange", again);
  }, [load]);

  const channelId = page?.source?.startsWith("chat:") ? page.source.slice(5) : null;
  const conversation = useMemo<Conversation>(() => {
    const origin = new URL(chatUrl).origin;
    const inChat = typeof window !== "undefined" && window.parent !== window;
    return {
      people,
      names: new Map(people.map((p) => [p.email, p.name])),
      focus: comment,
      comment: inChat && channelId
        ? (commentId, quote) =>
            new Promise((resolve) => {
              const on = (e: MessageEvent) => {
                if (e.source !== window.parent || e.origin !== origin || e.data?.type !== "synergy:commented" || e.data.id !== commentId) return;
                window.removeEventListener("message", on);
                resolve(typeof e.data.messageId === "string" ? e.data.messageId : null);
              };
              window.addEventListener("message", on);
              window.parent.postMessage({ type: "synergy-loop:comment", channelId, canvasId: id, id: commentId, quote }, origin);
            })
        : null,
      thread: (messageId) => {
        if (inChat) window.parent.postMessage({ type: "synergy-loop:thread", channelId, messageId }, origin);
        else window.open(`${origin}/?channel=${channelId}&msg=${messageId}`, "_blank", "noopener");
      },
    };
  }, [people, chatUrl, channelId, id, comment]);

  if (error) return <p className="embedmsg">{error}</p>;
  if (!page) return <p className="embedmsg">Loading…</p>;
  return (
    <main className="canvas">
      <PageEditor page={page} me={me} collabUrl={collabUrl} onRename={() => {}} conversation={conversation} />
    </main>
  );
}
