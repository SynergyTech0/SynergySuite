import { type ChildProcess, spawn } from "node:child_process";
import { type Server, createServer as createHttp } from "node:http";
import { createServer } from "node:net";
import path from "node:path";
import { HocuspocusProvider, HocuspocusProviderWebsocket } from "@hocuspocus/provider";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import * as Y from "yjs";
import { liveElements } from "../lib/scene.mjs";

const url = process.env.TEST_DATABASE_URL;
if (url) process.env.DATABASE_URL = url;
const SECRET = "collab-test";

const freePort = () => new Promise<number>((resolve) => {
  const s = createServer().listen(0, "127.0.0.1", () => {
    const { port } = s.address() as { port: number };
    s.close(() => resolve(port));
  });
});
const until = async (ok: () => unknown) => {
  for (let i = 0; i < 150 && !(await ok()); i++) await new Promise((r) => setTimeout(r, 100));
  expect(await ok()).toBeTruthy();
};

afterAll(async () => {
  if (url) await (await import("../lib/db")).db().close();
});

describe.skipIf(!url)("drawing through the collaboration server", async () => {
  const { linkedBoard, share } = await import("../lib/boards");
  const { q } = await import("../lib/db");
  const owner = { email: "draw-owner@example.com", name: "Owner" };
  const source = `chat:draw-${Date.now()}`;
  let child: ChildProcess, base: string, id: string;
  const call = (method: string, as: string | null, body?: unknown, secret = SECRET) => fetch(`${base}/svc/boards/${id}/drawing`, {
    method, headers: { "x-proxy-auth-secret": secret, ...(as ? { "x-auth-request-email": as, "x-auth-request-preferred-username": "Claude" } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });

  beforeAll(async () => {
    ({ id } = await linkedBoard({ source, title: "Draw", owner: owner.email, people: ["claude@agents.invalid"] }));
    await share(owner, id, "watcher@example.com", "viewer");
    const port = await freePort();
    base = `http://127.0.0.1:${port}`;
    child = spawn(process.execPath, ["server/collab.mjs"], {
      cwd: path.resolve(import.meta.dirname, ".."), stdio: "inherit",
      env: { ...process.env, DATABASE_URL: url, COLLAB_PORT: String(port), PROXY_SHARED_SECRET: SECRET, NODE_ENV: "production" },
    });
    await until(() => fetch(base).then((r) => r.ok, () => false));
  }, 20_000);
  afterAll(async () => {
    child?.kill();
    await q("DELETE FROM boards WHERE source = $1", [source]);
  });

  it("shows an agent's drawing live to someone with the board open, and saves it", async () => {
    class Signed extends WebSocket {
      constructor(u: string) {
        super(u, { headers: { "x-proxy-auth-secret": SECRET, "x-auth-request-email": owner.email } } as unknown as string[]);
      }
    }
    const doc = new Y.Doc();
    const socket = new HocuspocusProviderWebsocket({ url: base.replace("http", "ws"), WebSocketPolyfill: Signed });
    const provider = new HocuspocusProvider({ websocketProvider: socket, name: id, document: doc });
    try {
      await until(() => provider.synced);
      const res = await call("POST", "claude@agents.invalid", { title: "Plan", items: [{ id: "a", text: "Start" }, { id: "b", text: "End" }], links: [{ from: "a", to: "b" }] });
      expect(res.status).toBe(200);
      expect(await res.json()).toMatchObject({ added: 2, linked: 1 });
      await until(() => liveElements(doc.getMap("elements").values()).some((e) => e.text === "Start"));
    } finally {
      provider.destroy();
      socket.destroy();
    }
    await until(async () => (await q<{ text: string }>("SELECT text FROM boards WHERE id = $1", [id]))[0].text.includes("Start"));
    expect(await q("SELECT modified_by, element_count FROM boards WHERE id = $1", [id])).toEqual([{ modified_by: "claude@agents.invalid", element_count: 5 }]);
    expect((await (await call("GET", "claude@agents.invalid")).json()).areas[0].items).toHaveLength(2);
  }, 30_000);

  it("keeps both drawings when two agents draw at once", async () => {
    const all = await Promise.all(Array.from({ length: 30 }, (_, i) => call("POST", "claude@agents.invalid", { area: `area ${i}`, items: [{ id: "x", text: `From ${i}` }] })));
    expect(all.map((r) => r.status)).toEqual(Array(30).fill(200));
    expect((await (await call("GET", "claude@agents.invalid")).json()).areas).toHaveLength(31);
  });

  it("does not count looking, or a refused drawing, as a change", async () => {
    const stamp = () => q("SELECT modified_at, modified_by FROM boards WHERE id = $1", [id]);
    const before = await stamp();
    expect((await call("GET", owner.email)).status).toBe(200);
    expect((await call("POST", owner.email, { remove: ["nothing"] })).status).toBe(404);
    expect(await stamp()).toEqual(before);
  });

  it("refuses strangers, viewers and callers without the suite's secret", async () => {
    const drawing = { items: [{ id: "no", text: "No" }] };
    expect((await call("POST", "stranger@example.com", drawing)).status).toBe(404);
    expect((await call("GET", "stranger@example.com")).status).toBe(404);
    expect((await call("POST", "watcher@example.com", drawing)).status).toBe(403);
    expect((await call("GET", "watcher@example.com")).status).toBe(200);
    expect((await call("POST", "claude@agents.invalid", drawing, "wrong")).status).toBe(404);
    expect((await call("POST", null, drawing)).status).toBe(404);
    expect((await call("POST", "claude@agents.invalid", { items: [{ id: "a", type: "star" }] })).status).toBe(400);
  });
});

describe.skipIf(!url)("a Chat guest drawing with a ticket", async () => {
  const { linkedBoard, guestBoard } = await import("../lib/boards");
  const { q } = await import("../lib/db");
  const source = `chat:guest-${Date.now()}`;
  const guest = { email: "guest-0011223344556677@guests.invalid", name: "Dana" };
  const open = new Map([["good", source], ["elsewhere", "chat:other"]]);
  let child: ChildProcess, chat: Server, base: string, id: string;

  beforeAll(async () => {
    ({ id } = await linkedBoard({ source, title: "Guest", owner: "guest-owner@example.com", people: [] }));
    chat = createHttp(async (req, res) => {
      let raw = "";
      for await (const c of req) raw += c;
      const from = open.get(JSON.parse(raw).ticket);
      const ours = req.url === "/api/svc/guests/access" && req.headers["x-proxy-auth-secret"] === SECRET;
      res.end(JSON.stringify(ours && from ? { ok: true, source: from, guest } : { ok: false }));
    });
    await new Promise<void>((r) => chat.listen(0, "127.0.0.1", r));
    const port = await freePort();
    base = `http://127.0.0.1:${port}`;
    child = spawn(process.execPath, ["server/collab.mjs"], {
      cwd: path.resolve(import.meta.dirname, ".."), stdio: "inherit",
      env: {
        ...process.env, DATABASE_URL: url, COLLAB_PORT: String(port), PROXY_SHARED_SECRET: SECRET, NODE_ENV: "production", GUEST_CHECK_MS: "300",
        CHAT_INTERNAL_URL: `http://127.0.0.1:${(chat.address() as { port: number }).port}`,
      },
    });
    await until(() => fetch(base).then((r) => r.ok, () => false));
  }, 20_000);
  afterAll(async () => {
    child?.kill();
    chat?.close();
    await q("DELETE FROM boards WHERE source = $1", [source]);
  });

  const join = (ticket: string) => {
    const doc = new Y.Doc();
    const socket = new HocuspocusProviderWebsocket({ url: `${base.replace("http", "ws")}/collab/guest?ticket=${ticket}`, WebSocketPolyfill: WebSocket });
    const provider = new HocuspocusProvider({ websocketProvider: socket, name: id, document: doc });
    return { doc, provider, leave: () => { provider.destroy(); socket.destroy(); } };
  };

  it("lets the ticket's guest draw, and nobody else", async () => {
    const a = join("good"), b = join("elsewhere"), c = join("made-up");
    try {
      await until(() => a.provider.synced);
      a.doc.getMap("elements").set("x", JSON.stringify({ id: "x", type: "text", text: "From outside", x: 0, y: 0, version: 1, versionNonce: 1, index: "a0", isDeleted: false }));
      await until(async () => (await q<{ text: string }>("SELECT text FROM boards WHERE id = $1", [id]))[0].text.includes("From outside"));
      expect([b.provider.synced, c.provider.synced]).toEqual([false, false]);
      expect(b.doc.getMap("elements").size + c.doc.getMap("elements").size).toBe(0);

      open.delete("good");
      await until(() => !a.provider.synced);
    } finally {
      for (const x of [a, b, c]) x.leave();
    }
  }, 30_000);

  it("shows a guest only their own channel's board, without staff addresses", async () => {
    expect(await guestBoard(source, id)).toMatchObject({ id, role: "editor", owner: "", modifiedBy: null });
    await expect(guestBoard("chat:other", id)).rejects.toMatchObject({ status: 404 });
    await expect(guestBoard(source, "x")).rejects.toMatchObject({ status: 404 });
  });
});
