"use client";
import type { Editor } from "@tiptap/react";
import { useEffect, useRef, useState } from "react";

export type Person = { email: string; name: string };
type Open = { from: number; to: number; left: number; top: number; found: Person[] };

const TYPED = /(?:^|[\s(])@([\p{L}\p{N}][\p{L}\p{N} ._'-]{0,40})?$/u;

function look(editor: Editor, people: Person[]): Open | null {
  const { $from, empty } = editor.state.selection;
  if (!empty || !editor.isEditable || !$from.parent.isTextblock || $from.parent.type.spec.code) return null;
  const before = $from.parent.textBetween(0, $from.parentOffset, undefined, "\ufffc");
  const m = TYPED.exec(before);
  if (!m) return null;
  const typed = (m[1] ?? "").toLowerCase();
  const found = people.filter((p) => p.name.toLowerCase().startsWith(typed) || p.name.toLowerCase().split(/\s+/).some((w) => typed && w.startsWith(typed))).slice(0, 6);
  if (!found.length) return null;
  const from = $from.pos - typed.length - 1;
  const at = editor.view.coordsAtPos(from);
  return { from, to: $from.pos, left: Math.max(8, Math.min(at.left, window.innerWidth - 250)), top: at.bottom + 6, found };
}

export function MentionMenu({ editor, people }: { editor: Editor; people: Person[] }) {
  const [open, setOpen] = useState<Open | null>(null);
  const [at, setAt] = useState(0);
  const now = useRef({ open, at });
  now.current = { open, at };
  const shut = useRef(-1);

  const choose = (p: Person) => {
    const o = now.current.open;
    if (!o) return;
    editor.chain().focus().insertContentAt({ from: o.from, to: o.to }, [
      { type: "mention", attrs: { email: p.email, label: p.name, mid: crypto.randomUUID() } },
      { type: "text", text: " " },
    ]).run();
    setOpen(null);
  };
  const pick = useRef(choose);
  pick.current = choose;

  useEffect(() => {
    const on = () => {
      const next = editor.isFocused ? look(editor, people) : null;
      if (next && next.from === shut.current) return setOpen(null);
      if (!next) shut.current = -1;
      setOpen(next);
      setAt(0);
    };
    const away = () => setOpen(null);
    const key = (e: KeyboardEvent) => {
      const { open: o, at: i } = now.current;
      if (!o) return;
      if (e.key === "ArrowDown") setAt((i + 1) % o.found.length);
      else if (e.key === "ArrowUp") setAt((i - 1 + o.found.length) % o.found.length);
      else if (e.key === "Enter" || e.key === "Tab") pick.current(o.found[i]);
      else if (e.key === "Escape") {
        shut.current = o.from;
        setOpen(null);
      } else return;
      e.preventDefault();
      e.stopPropagation();
    };
    const dom = editor.view.dom;
    editor.on("transaction", on);
    editor.on("blur", away);
    dom.addEventListener("keydown", key, true);
    return () => {
      editor.off("transaction", on);
      editor.off("blur", away);
      dom.removeEventListener("keydown", key, true);
    };
  }, [editor, people]);

  if (!open) return null;
  return (
    <div className="menu mentionmenu" role="listbox" aria-label="People to mention" style={{ position: "fixed", left: open.left, top: open.top }}>
      {open.found.map((p, i) => (
        <button key={p.email} type="button" role="option" aria-selected={i === at} className={i === at ? "on" : ""} onMouseDown={(e) => (e.preventDefault(), choose(p))}>
          {p.name}
        </button>
      ))}
    </div>
  );
}
