import { type ChildProcess, spawn } from "node:child_process";
import { createServer } from "node:http";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { HocuspocusProvider, HocuspocusProviderWebsocket } from "@hocuspocus/provider";
import WebSocket from "ws";
import * as Y from "yjs";
import { applyEdit, mentionsIn, readEdit, toMarkdown } from "../lib/canvas-text.mjs";

const bob = { email: "bob@example.com", name: "Bob Ray" };

describe("canvas text", () => {
  const write = (doc: Y.Doc, edit: unknown, people = [bob]) => applyEdit(doc, readEdit(edit), people);

  it("keeps Markdown the same through a round trip", () => {
    const doc = new Y.Doc();
    const text = [
      "# Launch", "Ship **fast** and _safe_, see [the plan](https://example.com/plan) or `npm test`", "- one\n  - inner\n- two", "1. first\n2. second",
      "- [x] done\n- [ ] not done", "| A | B |\n| --- | --- |\n| 1 | x \\| y |", "> quoted", "```\ncode <b>\n```", "---", "snake_case_name stays, 2 * 3 * 4 too",
    ].join("\n\n");
    write(doc, { add: text });
    expect(toMarkdown(doc)).toBe(text);
  });

  it("writes under a heading, replaces a part and ticks items", () => {
    const doc = new Y.Doc();
    write(doc, { add: "# Goals\n\n- a\n\n## Detail\n\nsmall\n\n# Tasks\n\n- [ ] Call Ann\n- [ ] Book room" });
    write(doc, { add: "- b", under: "goals" });
    write(doc, { check: "call ann" });
    write(doc, { replace: "Detail", with: "bigger" });
    expect(toMarkdown(doc)).toBe("# Goals\n\n- a\n\n- b\n\n## Detail\n\nbigger\n\n# Tasks\n\n- [x] Call Ann\n- [ ] Book room");
    write(doc, { uncheck: ["Call Ann"], replace: "Goals", with: "" });
    expect(toMarkdown(doc)).toBe("# Goals\n\n# Tasks\n\n- [ ] Call Ann\n- [ ] Book room");
  });

  it("says what is wrong", () => {
    const doc = new Y.Doc();
    write(doc, { add: "# One\n\n# One" });
    expect(() => write(doc, {})).toThrow(/add/);
    expect(() => write(doc, { replace: "One" })).toThrow(/with/);
    expect(() => write(doc, { add: "x", under: "Two" })).toThrow(/headings are: One; One/);
    expect(() => write(doc, { add: "x", under: "One" })).toThrow(/More than one/);
    expect(() => write(doc, { check: "nope" })).toThrow(/no checklist item/);
    expect(() => write(doc, { add: "x".repeat(50_001) })).toThrow(/50000/);
  });

  it("turns @names into mentions of people in the conversation only", () => {
    const doc = new Y.Doc();
    write(doc, { add: "Ask @Bob Ray and @Carol, not a@Bob Ray or `@Bob Ray`" });
    const found = mentionsIn(doc);
    expect(found).toHaveLength(1);
    expect(found[0]).toMatchObject({ email: bob.email, text: "Ask @Bob Ray and @Carol, not a@Bob Ray or @Bob Ray" });
  });

  it("only makes web links", () => {
    const doc = new Y.Doc();
    write(doc, { add: "[x](javascript:alert(1)) https://example.com/a." });
    const html = doc.getXmlFragment("default").toString();
    expect(html).not.toContain('href="javascript');
    expect(toMarkdown(doc)).toContain("https://example.com/a.");
  });
});

const base = process.env.TEST_DATABASE_URL;
const PORT = 37312;
const SLOW = 30_000;

async function ownDatabase(url: string): Promise<string> {
  const { createDb } = await import("@synergy/db");
  const u = new URL(url);
  const name = `${u.pathname.slice(1)}_canvas`;
  const admin = createDb({ connectionString: url, max: 1 });
  if (!(await admin.q("SELECT 1 FROM pg_database WHERE datname = $1", [name])).rowCount) await admin.q(`CREATE DATABASE "${name}"`);
  await admin.close();
  u.pathname = `/${name}`;
  return u.toString();
}

async function until(check: () => boolean | Promise<boolean>, ms = 8000): Promise<void> {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (await check()) return;
    await new Promise((r) => setTimeout(r, 50));
  }
  throw new Error("timed out");
}

describe.skipIf(!base)("a conversation's canvas", async () => {
  if (base) process.env.DATABASE_URL = await ownDatabase(base);
  const loop = await import("../lib/loop");
  const canvas = await import("../lib/canvas");
  const { q, db } = await import("../lib/db");
  const alice = { email: "alice@example.com", name: "Alice" };
  const dave = { email: "dave@example.com", name: "Dave" };
  const person = (p: { email: string; name: string }, role = "editor") => ({ ...p, role });
  const told: { source: string; by: string; mentions: { email: string; text: string }[] }[] = [];
  const chat = createServer((req, res) => {
    let raw = "";
    req.on("data", (d) => (raw += d));
    req.on("end", () => {
      if (req.url === "/api/svc/canvas/mentions") told.push(JSON.parse(raw));
      res.end("{}");
    });
  });
  let server: ChildProcess;
  let page: string;
  const open: HocuspocusProvider[] = [];

  const connect = (email: string) => {
    const doc = new Y.Doc();
    const state = { closed: false };
    const Socket = class extends WebSocket {
      constructor(url: string, protocols?: string | string[]) {
        super(url, protocols, { headers: { "x-auth-request-email": email } });
      }
    };
    const provider = new HocuspocusProvider({
      websocketProvider: new HocuspocusProviderWebsocket({ url: `ws://127.0.0.1:${PORT}`, WebSocketPolyfill: Socket }),
      name: `page:${page}`, document: doc, onAuthenticationFailed: () => void (state.closed = true),
      onClose: ({ event }: { event: { code: number; reason: string } }) => void (/forbidden/i.test(event.reason) && (state.closed = true)),
    } as ConstructorParameters<typeof HocuspocusProvider>[0]);
    open.push(provider);
    return { doc, provider, state };
  };
  const call = async (email: string, edit?: object) => {
    const res = await fetch(`http://127.0.0.1:${PORT}/svc/pages/${page}/content`, {
      method: edit ? "POST" : "GET", headers: { "x-auth-request-email": email }, body: edit ? JSON.stringify(edit) : undefined,
    });
    return { status: res.status, ...(await res.json()) } as { status: number; markdown: string; error: string };
  };

  beforeAll(async () => {
    await q("SELECT 1");
    await q("TRUNCATE workspaces, components, visits CASCADE");
    await new Promise<void>((r) => chat.listen(0, "127.0.0.1", r));
    page = (await canvas.linkedCanvas({ source: "chat:7", title: "#design canvas", people: [person(alice), person(bob), person(dave, "viewer")] })).id;
    server = spawn(process.execPath, [path.join(import.meta.dirname, "../server/collab.mjs")], {
      env: { ...process.env, COLLAB_PORT: String(PORT), PROXY_SHARED_SECRET: "", NODE_ENV: "test", LOOP_RECHECK_MS: "300", CHAT_INTERNAL_URL: `http://127.0.0.1:${(chat.address() as { port: number }).port}` },
      stdio: ["ignore", "pipe", "inherit"],
    });
    await new Promise<void>((resolve) => server.stdout!.on("data", (d) => String(d).includes("collaboration server") && resolve()));
  }, SLOW);
  afterAll(async () => {
    for (const p of open) p.destroy();
    server?.kill();
    chat.close();
    await db().close();
  });

  it("is one canvas, open to exactly the people in the conversation", async () => {
    const again = await Promise.all([1, 2, 3].map(() => canvas.linkedCanvas({ source: "chat:8", title: "x", people: [person(alice), person(bob)] })));
    expect(new Set(again.map((a) => a.id)).size).toBe(1);
    expect(again.filter((a) => a.created)).toHaveLength(1);
    const id = again[0].id;
    expect(await loop.getPage(alice, id)).toMatchObject({ role: "editor", source: "chat:8", main: true });
    await canvas.linkedCanvas({ source: "chat:8", title: "y", people: [person(alice, "viewer")] });
    expect(await loop.getPage(alice, id)).toMatchObject({ role: "viewer" });
    await expect(loop.getPage(bob, id)).rejects.toMatchObject({ status: 404 });
    await expect(canvas.linkedCanvas({ source: "meet:8", people: [] })).rejects.toThrow("Bad source");
  });

  it("keeps its people and name in Chat's hands", async () => {
    const { workspace_id: ws } = await loop.getPage(alice, page);
    await expect(loop.addWorkspaceMember(alice, ws, { email: "eve@example.com", role: "editor" })).rejects.toMatchObject({ status: 403 });
    await expect(loop.removeWorkspaceMember(alice, ws, bob.email)).rejects.toMatchObject({ status: 403 });
    await expect(loop.updateWorkspace(alice, ws, { name: "Mine" })).rejects.toMatchObject({ status: 403 });
    await expect(loop.deletePage(alice, page)).rejects.toMatchObject({ status: 403 });
    await expect(loop.deleteWorkspace(alice, ws)).rejects.toMatchObject({ status: 403 });
    expect((await loop.getWorkspace(alice, ws)).members.map((m: { name?: string | null }) => m.name).sort()).toEqual(["Alice", "Bob Ray", "Dave"]);
    const part = await loop.createComponent(alice, { kind: "tasks", workspaceId: ws });
    await expect(loop.getComponent({ email: "eve@example.com", name: "Eve" }, part.id)).rejects.toMatchObject({ status: 404 });
  });

  it("is read and changed as text, seen live, and tells the person mentioned once", async () => {
    const live = connect(alice.email);
    await until(() => live.provider.isSynced);
    expect(await call(bob.email, { add: "# Plan\n\n- [ ] Ask @Alice about the venue and all of the other open points" })).toMatchObject({ status: 200 });
    await until(() => toMarkdown(live.doc).includes("# Plan"));
    await until(() => told.length === 1);
    expect(told[0]).toMatchObject({ source: "chat:7", by: bob.email, mentions: [{ email: alice.email, text: "Ask @Alice about the venue and all of the other open points" }] });
    await call(bob.email, { check: "Ask @Alice about the venue and all of the other open points" });
    expect((await call(alice.email)).markdown).toContain("- [x] Ask @Alice");
    expect(told).toHaveLength(1);
    expect(await call(dave.email)).toMatchObject({ status: 200 });
    expect(await call(dave.email, { add: "no" })).toMatchObject({ status: 403 });
    expect(await call("eve@example.com")).toMatchObject({ status: 404 });
    expect(await call(bob.email, { replace: "Nope", with: "x" })).toMatchObject({ status: 404 });
  }, SLOW);

  it("credits a mention typed by a person to that person", async () => {
    const live = connect(alice.email);
    await until(() => live.provider.isSynced);
    const p = new Y.XmlElement("paragraph");
    const m = new Y.XmlElement("mention");
    for (const [k, v] of Object.entries({ email: bob.email, label: bob.name, mid: "typed-1" })) m.setAttribute(k, v);
    p.insert(0, [new Y.XmlText("See "), m]);
    live.doc.getXmlFragment("default").insert(0, [p]);
    await until(() => told.length === 2);
    expect(told[1]).toMatchObject({ by: alice.email, mentions: [{ email: bob.email, text: "See @Bob Ray" }] });
  }, SLOW);

  it("keeps versions, so a cleared canvas can be brought back", async () => {
    const before = (await canvas.listVersions(alice, page)).versions;
    expect(before[0].editors.length).toBeGreaterThan(0);
    await call(alice.email, { replace: "Plan", with: "gone" });
    const { versions, canRestore } = await canvas.listVersions(alice, page);
    expect(canRestore).toBe(true);
    expect((await canvas.listVersions(dave, page)).canRestore).toBe(false);
    expect(versions.length).toBe(before.length + 1);
    const doc = new Y.Doc();
    Y.applyUpdate(doc, Buffer.from((await canvas.getVersion(alice, page, versions[1].id)).state, "base64"));
    expect(toMarkdown(doc)).toContain("about the venue");
    await expect(canvas.getVersion({ email: "eve@example.com", name: "Eve" }, page, versions[1].id)).rejects.toMatchObject({ status: 404 });
    await expect(canvas.getVersion(alice, page, "1; DROP")).rejects.toMatchObject({ status: 404 });
  }, SLOW);

  it("closes on someone who leaves while it is open", async () => {
    const live = connect(bob.email);
    await until(() => live.provider.isSynced);
    await canvas.linkedCanvas({ source: "chat:7", title: "#design canvas", people: [person(alice)] });
    await until(() => live.state.closed);
  }, SLOW);

  it("goes away with the conversation", async () => {
    expect(await canvas.dropCanvas("chat:8")).toEqual({ kept: false });
    expect(await q("SELECT 1 FROM workspaces WHERE source = 'chat:8'")).toHaveLength(0);
    expect(await canvas.dropCanvas("chat:8")).toEqual({ kept: false });
  });
});
