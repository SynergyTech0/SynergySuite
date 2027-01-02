import type { Platform } from "@/lib/rules";

export async function api<T = { ok: true }>(path: string, method = "GET", json?: unknown): Promise<T> {
  const res = await fetch(path, { method, headers: json === undefined ? undefined : { "content-type": "application/json" }, body: json === undefined ? undefined : JSON.stringify(json) });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error((data as { error?: string }).error || `That didn't work (${res.status})`);
  return data as T;
}

export type Account = { id: string; platform: Platform; handle: string; connected: boolean; error: string | null };
export type AppInfo = { id: string; name: string; ready: boolean; reviewed: boolean; idName?: string; secretName?: string; callback?: string; clientId?: string };
export type Me = {
  email: string; admin: boolean; accounts: Account[]; maxBytes: number; voice: string; apps: AppInfo[]; connector: string; ais: { id: string; name: string; last_used: string | null }[];
  page: { on: boolean; slug: string; title: string; intro: string; url: string };
  ai: { provider: string; model: string; ownKey: boolean; shared: boolean }; providers: { id: string; name: string }[];
};
export type Link = { id: string; name: string; url: string; counted: boolean; on_page: boolean; clicks: number };

export const number = (n: number | null | undefined) => (n == null ? "–" : n.toLocaleString());
export const when = (d: string) => new Date(d).toLocaleString([], { weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });

export const STATES: Record<string, [string, string]> = {
  draft: ["Draft", ""], scheduled: ["Waiting", "info"], preparing: ["Sending", "info"], sending: ["Sending", "info"], checking: ["Checking", "info"],
  posted: ["Posted", "good"], inbox: ["In TikTok inbox", "warn"], failed: ["Not posted", "bad"], unsure: ["Check this one", "warn"],
};
