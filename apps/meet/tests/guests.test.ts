import { beforeEach, describe, expect, it, vi } from "vitest";
import { TokenVerifier } from "livekit-server-sdk";

const { session, createRoom } = vi.hoisted(() => ({ session: vi.fn(), createRoom: vi.fn(async () => ({})) }));
vi.mock("@/lib/session", () => ({ getServerSession: session }));
vi.mock("@/lib/livekit", () => import("../lib/livekit"));
vi.mock("@/lib/huddles", () => import("../lib/huddles"));
vi.mock("livekit-server-sdk", async (load) => ({ ...(await load<object>()), RoomServiceClient: class { createRoom = createRoom; } }));
const { POST } = await import("../app/api/token/route");

const ROOM = `huddle-${"b".repeat(32)}`;
const KEY = "test-key", SIGNER = "test-signer-".repeat(4);
const dana = { email: "guest-0011223344556677@guests.invalid", name: "Dana Lee" };
const join = async (body: object) => {
  const res = await POST(new Request("http://x/api/token", { method: "POST", body: JSON.stringify(body) }));
  return { status: res.status, body: await res.json() };
};

describe("a Chat guest joining a huddle", () => {
  const asked: unknown[] = [];
  beforeEach(() => {
    asked.length = 0;
    createRoom.mockClear();
    session.mockResolvedValue(null);
    vi.stubEnv("LIVEKIT_API_KEY", KEY);
    vi.stubEnv("LIVEKIT_API_SECRET", SIGNER);
    vi.stubEnv("LIVEKIT_API_URL", "http://livekit.test");
    vi.stubGlobal("fetch", async (_url: string, init: RequestInit) => {
      const body = JSON.parse(String(init.body));
      asked.push(body);
      const ok = body.ticket === "good" || body.email === "ann@example.com";
      return Response.json(ok ? { ok: true, title: "Huddle in #deal", ...(body.ticket ? { guest: dana } : {}) } : { ok: false, error: "No" });
    });
  });

  it("uses the name and identity Chat gives, never the browser's, and can't create rooms", async () => {
    const r = await join({ room: ROOM, ticket: "good", guestName: "Ann", identity: "ann@example.com" });
    expect(r.body).toMatchObject({ identity: dana.email, isStaff: false, title: "Huddle in #deal" });
    const claims = await new TokenVerifier(KEY, SIGNER).verify(r.body.token);
    expect(claims).toMatchObject({ sub: dana.email, name: dana.name, video: { room: ROOM, roomJoin: true, roomCreate: false } });
    expect(createRoom).toHaveBeenCalledWith({ name: ROOM });
  });

  it("refuses a bad ticket or none", async () => {
    expect((await join({ room: ROOM, ticket: "bad" })).status).toBe(403);
    expect((await join({ room: ROOM, guestName: "Dana" })).status).toBe(401);
    expect((await join({ room: ROOM, ticket: "x".repeat(2000) })).status).toBe(401);
    expect(createRoom).not.toHaveBeenCalled();
  });

  it("leaves staff and ordinary meetings as they were", async () => {
    session.mockResolvedValue({ user: { email: "ann@example.com", name: "Ann" } });
    expect((await join({ room: ROOM })).body).toMatchObject({ identity: "ann@example.com", isStaff: true });
    expect((await join({ room: "standup", ticket: "good" })).body).toMatchObject({ identity: "ann@example.com", isStaff: true });
    expect(asked).toEqual([{ room: ROOM, email: "ann@example.com" }]);
    session.mockResolvedValue(null);
    expect((await join({ room: "standup", ticket: "good", guestName: "Sam" })).body.identity).toMatch(/^guest:Sam#/);
  });
});
