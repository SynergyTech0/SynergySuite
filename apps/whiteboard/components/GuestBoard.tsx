"use client";
import { useEffect, useState } from "react";
import type { Board } from "@/lib/boards";
import { BoardScreen } from "./BoardScreen";
import { api } from "./client";

type Opened = { board: Board; me: { email: string; name: string }; ticket: string };

export function GuestBoard({ id, collabUrl }: { id: string; collabUrl: string }) {
  const [opened, setOpened] = useState<Opened | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    const ticket = window.location.hash.slice(1);
    api<Omit<Opened, "ticket">>(`/guest/${encodeURIComponent(id)}/board`, { headers: { "x-guest-ticket": ticket } }).then(
      (o) => setOpened({ ...o, ticket }),
      (e) => setError((e as Error).message),
    );
  }, [id]);

  if (error) {
    return (
      <div className="empty">
        <h1>Can&apos;t open this board</h1>
        <p>{error}</p>
      </div>
    );
  }
  if (!opened) return <p className="pad muted">Opening the board…</p>;
  return <BoardScreen id={id} me={{ ...opened.me, ai: false }} guestBoard={opened.board} collabUrl={`${collabUrl}/guest?ticket=${encodeURIComponent(opened.ticket)}`} />;
}
