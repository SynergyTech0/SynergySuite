import { describe, expect, it, vi } from "vitest";
import { chatUrl, huddleAccess, huddleRefusal, isHuddle, newWatch, peopleIn, reportHuddles } from "../lib/huddles";
import { addStroke, opacityOf, pictureBox, pointIn, readStroke, still } from "../lib/draw";

const ROOM = `huddle-${"a".repeat(32)}`;
const answer = (body: unknown, status = 200) => vi.fn(async (_url: string, _init: RequestInit) => new Response(JSON.stringify(body), { status })) as unknown as typeof fetch;

describe("who can join a huddle", () => {
  it("asks Chat as a suite server", async () => {
    const f = answer({ ok: true, title: "Huddle in #design" });
    expect(await huddleAccess(ROOM, "a@x.com", { env: { NODE_ENV: "production", PROXY_SHARED_SECRET: "s" }, fetch: f })).toEqual({ ok: true, title: "Huddle in #design" });
    const [url, init] = (f as unknown as { mock: { calls: [string, RequestInit][] } }).mock.calls[0];
    expect(url).toBe("http://chat:3080/api/svc/huddles/access");
    expect((init.headers as Record<string, string>)["x-proxy-auth-secret"]).toBe("s");
    expect(JSON.parse(String(init.body))).toEqual({ room: ROOM, email: "a@x.com" });
    expect(chatUrl({ CHAT_INTERNAL_URL: "http://c:1/" })).toBe("http://c:1");
  });

  it("refuses guests, odd names, and everyone while Chat can't answer", async () => {
    const ok = answer({ ok: true });
    expect(await huddleAccess(ROOM, undefined, { fetch: ok })).toMatchObject({ ok: false, status: 401 });
    for (const name of ["huddle-1", "HUDDLE-" + "a".repeat(32), ROOM + "x"]) expect(await huddleAccess(name, "a@x.com", { fetch: ok })).toMatchObject({ ok: false, status: 404 });
    expect(ok).not.toHaveBeenCalled();
    expect(await huddleAccess(ROOM, "a@x.com", { fetch: answer({ ok: false, error: "No" }) })).toEqual({ ok: false, error: "No", status: 403 });
    expect(await huddleAccess(ROOM, "a@x.com", { fetch: answer({}, 404) })).toMatchObject({ ok: false, status: 503 });
    expect(await huddleAccess(ROOM, "a@x.com", { fetch: answer({}) })).toMatchObject({ ok: false, status: 403 });
  });

  it("leaves other meetings alone", async () => {
    const f = answer({});
    expect(await huddleRefusal("standup", undefined, { fetch: f })).toBeNull();
    expect(f).not.toHaveBeenCalled();
    expect(isHuddle("HUDDLE-x") && !isHuddle("chat-1-abc") && !isHuddle(4)).toBe(true);
  });
});

describe("telling Chat who is in a huddle", () => {
  const kit = (rooms: Record<string, { identity: string; kind?: number }[]>) => ({
    listRooms: vi.fn(async () => Object.keys(rooms).map((name) => ({ name }))),
    listParticipants: vi.fn(async (n: string) => rooms[n]),
    removeParticipant: vi.fn(async () => undefined),
  });
  type Lk = Parameters<typeof reportHuddles>[1];

  it("counts people, not recorders, transcribers or phones", () => {
    expect(peopleIn([{ identity: "a@x.com", kind: 0 }, { identity: "EG_1", kind: 2 }, { identity: "sip", kind: 3 }, { identity: "synergy-captions-transcriber", kind: 0 }])).toEqual(["a@x.com"]);
  });

  it("reports huddles only, and removes only the people Chat names", async () => {
    const lk = kit({ [ROOM]: [{ identity: "a@x.com" }, { identity: "b@x.com" }], standup: [{ identity: "c@x.com" }] });
    const f = answer({ remove: [{ room: ROOM, identity: "b@x.com" }, { room: "standup", identity: "c@x.com" }], open: 1 });
    const w = newWatch();
    expect(await reportHuddles(w, lk as unknown as Lk, { fetch: f })).toBe(true);
    expect(JSON.parse(String((f as unknown as { mock: { calls: [string, RequestInit][] } }).mock.calls[0][1].body))).toEqual({ rooms: [{ name: ROOM, people: ["a@x.com", "b@x.com"] }] });
    expect(lk.removeParticipant.mock.calls).toEqual([[ROOM, "b@x.com"]]);
    expect(w.open).toBe(1);
  });

  it("stays quiet when nothing is happening, and says nothing when LiveKit fails", async () => {
    const f = answer({ remove: [], open: 0 });
    const w = { ...newWatch(), told: 1000 };
    expect(await reportHuddles(w, kit({}) as unknown as Lk, { fetch: f, now: 5000 })).toBe(false);
    expect(await reportHuddles(w, kit({}) as unknown as Lk, { fetch: f, now: 30_000 })).toBe(true);
    const broken = { ...kit({ [ROOM]: [] }), listParticipants: vi.fn(async () => { throw new Error("down"); }) };
    await expect(reportHuddles(w, broken as unknown as Lk, { fetch: f })).rejects.toThrow("down");
    expect(f).toHaveBeenCalledTimes(1);
  });
});

describe("drawing on a shared screen", () => {
  const pack = (v: unknown) => new TextEncoder().encode(typeof v === "string" ? v : JSON.stringify(v));

  it("finds the picture inside its tile, so a line lands in the same place for everyone", () => {
    expect(pictureBox(1000, 1000, 1600, 800)).toEqual({ left: 0, top: 250, width: 1000, height: 500 });
    expect(pictureBox(0, 10, 1, 1)).toBeNull();
    expect(pointIn({ left: 0, top: 250, width: 1000, height: 500 }, 500, 500)).toEqual([0.5, 0.5]);
    expect(pointIn({ left: 0, top: 250, width: 1000, height: 500 }, 500, 100)).toBeNull();
  });

  it("ignores anything that isn't a line", () => {
    expect(readStroke(pack({ id: "1", share: "s", points: [[0, 1]] }))).toEqual({ id: "1", share: "s", points: [[0, 1]] });
    for (const bad of ["{", { id: "1", share: "s", points: [] }, { id: "1", share: "s", points: [[0, 2]] }, { id: "1", share: "s", points: [["0", 1]] }, { id: 1, share: "s", points: [[0, 0]] }, null,
      { id: "1", share: "s", points: Array(401).fill([0, 0]) }]) expect(readStroke(pack(bad))).toBeNull();
  });

  it("joins the parts of a line, keeps people's lines apart, and fades them", () => {
    const part = (n: number) => ({ id: "1", share: "s", points: [[n, n]] as [number, number][] });
    let s = addStroke([], { identity: "a" }, part(0), 0);
    s = addStroke(s, { identity: "a" }, part(1), 100);
    s = addStroke(s, { identity: "b" }, part(0.5), 100);
    expect(s.map((x) => x.points.length)).toEqual([2, 1]);
    expect(opacityOf(s[0], 200)).toBe(1);
    expect(opacityOf(s[0], 5600)).toBe(0.5);
    expect(still(s, 7000)).toEqual([]);
  });
});
