"use client";
import { EditorContent, useEditor } from "@tiptap/react";
import { useEffect, useMemo, useRef, useState } from "react";
import { yXmlFragmentToProsemirrorJSON } from "y-prosemirror";
import * as Y from "yjs";
import { api } from "./client";
import { contentKit } from "./editorKit";

type Version = { id: string; editors: string[]; started_at: string; saved_at: string };

const when = (iso: string) => new Date(iso).toLocaleString([], { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });

function Look({ content }: { content: object }) {
  const editor = useEditor({ extensions: contentKit(), content, editable: false, immediatelyRender: false, editorProps: { attributes: { class: "prose page", "aria-label": "Earlier version" } } }, [content]);
  return <EditorContent editor={editor} />;
}

export function History({ pageId, names, onRestore, onClose }: {
  pageId: string; names: Map<string, string>; onRestore: (content: object) => void; onClose: () => void;
}) {
  const [list, setList] = useState<Version[] | null>(null);
  const [canRestore, setCanRestore] = useState(false);
  const [shown, setShown] = useState<{ id: string; content: object } | null>(null);
  const [error, setError] = useState("");
  const who = useMemo(() => (v: Version) => v.editors.map((e) => names.get(e) ?? e).join(", "), [names]);

  const wanted = useRef("");
  const show = async (id: string) => {
    wanted.current = id;
    setError("");
    try {
      const { state } = await api<{ state: string }>(`/api/pages/${pageId}/versions/${id}`);
      if (wanted.current !== id) return;
      const doc = new Y.Doc();
      Y.applyUpdate(doc, Uint8Array.from(atob(state), (c) => c.charCodeAt(0)));
      setShown({ id, content: yXmlFragmentToProsemirrorJSON(doc.getXmlFragment("default")) });
      doc.destroy();
    } catch (e) {
      setError((e as Error).message);
    }
  };
  useEffect(() => {
    api<{ versions: Version[]; canRestore: boolean }>(`/api/pages/${pageId}/versions`).then((r) => {
      setList(r.versions);
      setCanRestore(r.canRestore);
      if (r.versions[0] && !wanted.current) void show(r.versions[0].id);
    }, (e) => setError((e as Error).message));
  }, [pageId]);

  const at = list?.findIndex((v) => v.id === shown?.id) ?? -1;
  return (
    <div className="history">
      <div className="historyhead">
        <h2>Version history</h2>
        {canRestore && shown && at > 0 && <button className="btn small primary" onClick={() => onRestore(shown.content)}>Restore this version</button>}
        <button className="btn small" onClick={onClose}>Close history</button>
      </div>
      {error && <p className="error small" role="alert">{error}</p>}
      {list?.length === 0 && <p className="muted">Nothing has been written here yet.</p>}
      <div className="historycols">
        <ul className="list versions">
          {list?.map((v, i) => (
            <li key={v.id}>
              <button className={v.id === shown?.id ? "on" : ""} aria-current={v.id === shown?.id} onClick={() => show(v.id)}>
                <span>{i === 0 ? "Latest" : when(v.saved_at)}</span>
                <span className="muted small">{[i === 0 && when(v.saved_at), who(v)].filter(Boolean).join(" · ")}</span>
              </button>
            </li>
          ))}
        </ul>
        {shown && <div className="grow"><Look key={shown.id} content={shown.content} /></div>}
      </div>
    </div>
  );
}
