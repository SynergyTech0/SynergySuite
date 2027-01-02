import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { after, before, describe, it } from "node:test";

const url = process.env.TEST_DATABASE_URL;
const ID = "0b5e2d2c-1111-4222-8333-444455556666";
const alice = { email: "alice@example.com", name: "Alice", org: "synergy" };
const bob = { email: "bob@example.com", name: "Bob", org: "synergy" };
const zip = (s: string) => new Uint8Array(Buffer.from(`PK${s}`));
const status = (n: number) => (e: unknown) => (e as { status?: number }).status === n;

describe("Drive files in Office", { skip: !url }, () => {
  let drive: typeof import("../lib/drive.ts");
  let db: typeof import("../lib/db.ts");
  const file = { id: ID, name: "Plan.docx", kind: "file", size: 9, version: 3, role: "editor" };
  let content = Buffer.from("PKone");
  const seen: { path: string; email?: string; secret?: string }[] = [];
  const server = createServer(async (req, res) => {
    const u = new URL(req.url!, "http://x");
    seen.push({ path: req.url!, email: req.headers["x-auth-request-email"] as string, secret: req.headers["x-proxy-auth-secret"] as string });
    const send = (code: number, body: unknown) => res.writeHead(code, { "content-type": "application/json" }).end(JSON.stringify(body));
    if (req.headers["x-auth-request-email"] !== alice.email) return send(404, { error: "Not found" });
    if (req.method === "PUT") {
      const base = u.searchParams.get("base");
      if (file.role === "viewer") return send(403, { error: "You can only view this" });
      if (base && Number(base) !== file.version) return send(409, { error: "changed", version: file.version });
      const parts: Buffer[] = [];
      for await (const c of req) parts.push(c as Buffer);
      content = Buffer.concat(parts);
      return send(200, { ...file, version: ++file.version });
    }
    if (u.pathname.endsWith("/content")) return res.end(content);
    send(200, file);
  });

  before(async () => {
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    process.env.DATABASE_URL = url;
    process.env.DRIVE_INTERNAL_URL = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    process.env.PROXY_SHARED_SECRET = "test-secret";
    drive = await import("../lib/drive.ts");
    db = await import("../lib/db.ts");
    await db.q("DELETE FROM documents WHERE owner_email LIKE '%@example.com'");
  });
  after(async () => {
    server.close();
    await db?.pool().end();
  });
  const open = (me = alice) => drive.openFile(me, ID, async () => null);

  it("opens a file once, and keeps editing the same document", async () => {
    const first = await open();
    assert.deepEqual([first.kind, first.name, first.load], ["doc", "Plan.docx", true]);
    assert.deepEqual(seen[0], { path: `/api/items/${ID}`, email: alice.email, secret: "test-secret" });
    assert.equal((await open()).load, true);
    assert.equal(await (await drive.readFile(alice, first.id)).text(), "PKone");
    await assert.rejects(drive.saveFile(alice, first.id, zip("blank"), false), status(409));
    assert.equal(content.toString(), "PKone");
    await drive.loaded(alice, first.id);
    const again = await open();
    assert.deepEqual([again.id, again.load], [first.id, false]);
  });

  it("saves back as the next version, and asks before going over someone else's", async () => {
    const { id } = await open();
    assert.deepEqual(await drive.saveFile(alice, id, zip("two"), false), { version: 4 });
    assert.equal(content.toString(), "PKtwo");
    assert.equal((await open()).id, id);
    file.version = 5;
    await assert.rejects(drive.saveFile(alice, id, zip("three"), false), (e) => status(409)(e) && (e as { data: { version: number } }).data.version === 5);
    assert.deepEqual(await drive.status(alice, id), { linked: true, driveId: ID, name: "Plan.docx", ready: true, canSave: true, changed: true });
    const fresh = await open();
    assert.notEqual(fresh.id, id);
    assert.equal(fresh.load, true);
    assert.deepEqual(await drive.saveFile(alice, id, zip("three"), true), { version: 6 });
  });

  it("follows who may see and change the file", async () => {
    await assert.rejects(open(bob), status(404));
    const { id } = await open();
    await assert.rejects(drive.readFile(bob, id), status(404));
    await assert.rejects(drive.saveFile(bob, id, zip("x"), true), status(404));
    await drive.loaded(alice, id);
    file.role = "viewer";
    assert.equal(((await drive.status(alice, id)) as { canSave: boolean }).canSave, false);
    await assert.rejects(drive.saveFile(alice, id, zip("x"), true), status(403));
  });

  it("only opens Word, Excel and PowerPoint files", async () => {
    for (const [name, kind] of [["a.docx", "doc"], ["a.XLSX", "sheet"], ["a.xlsm", "sheet"], ["a.pptx", "slide"], ["a.pdf", null], ["docx", null]] as const) assert.equal(drive.kindOf(name), kind);
    await assert.rejects(drive.openFile(alice, "../x", async () => null), status(404));
  });
});
