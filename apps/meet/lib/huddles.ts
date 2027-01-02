import { RoomServiceClient } from "livekit-server-sdk";
import { livekitApiUrl } from "./livekit";

type Env = Record<string, string | undefined>;
type Opts = { env?: Env; fetch?: typeof fetch; ticket?: string };
type Room = { name: string; people: string[] };

const HUDDLE = /^huddle-[0-9a-f]{32}(?:__b\d{1,2})?$/;
const PERSON = 0;
const HELPERS = /^(synergy-captions|phone-agent|EG_)/;
const LOOK_MS = 3000;
const QUIET_MS = 20_000;

export const isHuddle = (room: unknown): room is string => typeof room === "string" && /^huddle-/i.test(room);

export function chatUrl(env: Env = process.env): string {
  const u = env.CHAT_INTERNAL_URL || (env.NODE_ENV === "production" ? "http://chat:3080" : "http://localhost:3080");
  return u.replace(/\/+$/, "");
}

async function askChat<T>(path: string, body: unknown, opts: Opts): Promise<T> {
  const env = opts.env ?? process.env;
  const res = await (opts.fetch ?? fetch)(`${chatUrl(env)}/api/svc/huddles/${path}`, {
    method: "POST",
    headers: { "content-type": "application/json", ...(env.PROXY_SHARED_SECRET ? { "x-proxy-auth-secret": env.PROXY_SHARED_SECRET } : {}) },
    body: JSON.stringify(body),
    cache: "no-store",
    signal: AbortSignal.timeout(8000),
  });
  if (!res.ok) throw new Error(`Chat answered ${res.status}`);
  return (await res.json()) as T;
}

export type Guest = { email: string; name: string };
export type Access = { ok: true; title: string; guest?: Guest } | { ok: false; error: string; status: number };

export async function huddleAccess(room: string, email: string | undefined, opts: Opts = {}): Promise<Access> {
  if (!HUDDLE.test(room)) return { ok: false, error: "This huddle doesn’t exist.", status: 404 };
  if (!email && !opts.ticket) return { ok: false, error: "Sign in to join this huddle.", status: 401 };
  try {
    const a = await askChat<{ ok?: boolean; title?: string; error?: string; guest?: Guest }>("access", opts.ticket ? { room, ticket: opts.ticket } : { room, email }, opts);
    if (a.ok === true && (!opts.ticket || a.guest?.email)) return { ok: true, title: a.title || "Huddle", ...(opts.ticket ? { guest: a.guest } : {}) };
    return { ok: false, error: a.error || "You can’t join this huddle.", status: 403 };
  } catch {
    return { ok: false, error: "Couldn’t check who can join this huddle. Try again in a moment.", status: 503 };
  }
}

export async function huddleRefusal(room: unknown, email: string | undefined, opts: Opts = {}): Promise<{ error: string; status: number } | null> {
  if (!isHuddle(room)) return null;
  const a = await huddleAccess(room, email, opts);
  return a.ok ? null : { error: a.error, status: a.status };
}

export function peopleIn(participants: { identity: string; kind?: number }[]): string[] {
  return participants.filter((p) => (p.kind ?? PERSON) === PERSON && !HELPERS.test(p.identity)).map((p) => p.identity);
}

export async function openRoom(room: string): Promise<void> {
  const { LIVEKIT_API_KEY: key, LIVEKIT_API_SECRET: secret } = process.env;
  if (key && secret && !room.includes("__b")) await new RoomServiceClient(livekitApiUrl(), key, secret).createRoom({ name: room });
}

type LiveKit = Pick<RoomServiceClient, "listRooms" | "listParticipants" | "removeParticipant">;
export type Watch = { told: number; open: number; busy: boolean; failing: boolean };
export const newWatch = (): Watch => ({ told: 0, open: 0, busy: false, failing: false });

export async function reportHuddles(w: Watch, lk: LiveKit, opts: Opts & { now?: number } = {}): Promise<boolean> {
  const now = opts.now ?? Date.now();
  const names = (await lk.listRooms()).map((r) => r.name).filter((n) => HUDDLE.test(n));
  if (!names.length && !w.open && now - w.told < QUIET_MS) return false;
  const rooms: Room[] = await Promise.all(names.map(async (name) => ({ name, people: peopleIn(await lk.listParticipants(name)) })));
  const { remove = [], open = 0 } = await askChat<{ remove?: { room: string; identity: string }[]; open?: number }>("present", { rooms }, opts);
  w.told = now;
  w.open = open;
  await Promise.all(remove
    .filter((r) => rooms.some((x) => x.name === r.room && x.people.includes(r.identity)))
    .map((r) => lk.removeParticipant(r.room, r.identity).catch(() => {})));
  return true;
}

export function startHuddleWatch(): void {
  const { LIVEKIT_API_KEY: key, LIVEKIT_API_SECRET: secret } = process.env;
  const g = globalThis as { __huddleWatch?: NodeJS.Timeout };
  if (!key || !secret || g.__huddleWatch) return;
  const lk = new RoomServiceClient(livekitApiUrl(), key, secret);
  const w = newWatch();
  g.__huddleWatch = setInterval(async () => {
    if (w.busy) return;
    w.busy = true;
    try {
      await reportHuddles(w, lk);
      w.failing = false;
    } catch (e) {
      if (!w.failing) console.warn("[huddles] couldn’t report who is in them:", (e as Error).message);
      w.failing = true;
    } finally {
      w.busy = false;
    }
  }, LOOK_MS);
  g.__huddleWatch.unref?.();
}
