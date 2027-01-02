// Synergy Whiteboard real-time collaboration server.
// Hocuspocus (MIT) speaks the Yjs sync protocol over WebSocket. A board is one Yjs document
// (see lib/scene.mjs): every shape anyone draws is merged into it live, and everyone's cursor is
// shared through Yjs awareness. The whole document is kept in Postgres (boards.ydoc), so a board
// reopens exactly as it was left, with its words copied out for search.
//
// Access is checked on every connection with the same rules as the web app (lib/access.mjs):
// the gateway signs people in and passes who they are; someone who can only view the board is
// connected read-only, so their client can watch but its changes are dropped here.
import { Hocuspocus } from "@hocuspocus/server";
import { cameThroughGateway, identify, optionsFromEnv } from "@synergy/identity";
import pg from "pg";
import * as Y from "yjs";
import { ACCESS_SQL, RANK, UUID, roleFrom } from "../lib/access.mjs";
import { DrawError, draw, read } from "../lib/draw.mjs";
import { GUEST_BOARD_SQL, guestFor } from "../lib/guest.mjs";
import { ELEMENTS, FILES, MAX_FILE_CHARS, sceneSummary } from "../lib/scene.mjs";

const pool = new pg.Pool({
  connectionString: process.env.DATABASE_URL ?? "postgres://postgres@127.0.0.1:5499/whiteboard",
  max: 8,
});

const DRAWING = /^\/svc\/boards\/([0-9a-f-]{36})\/drawing$/i;
const MAX_BODY = 2 * 1024 * 1024;

async function bodyOf(request) {
  const parts = [];
  let size = 0;
  for await (const part of request) {
    size += part.length;
    if (size > MAX_BODY) throw new DrawError("That drawing is too large", 413);
    parts.push(part);
  }
  try {
    return JSON.parse(Buffer.concat(parts).toString("utf8"));
  } catch {
    throw new DrawError("Send JSON");
  }
}

const turns = new Map();

async function inTurn(id, work) {
  const turn = (turns.get(id) ?? Promise.resolve()).then(work);
  const settled = turn.catch(() => {});
  turns.set(id, settled);
  try {
    return await turn;
  } finally {
    if (turns.get(id) === settled) turns.delete(id);
  }
}

async function elementsNow(id, hocuspocus) {
  await hocuspocus.loadingDocuments.get(id);
  let doc = hocuspocus.documents.get(id);
  if (!doc) {
    const { rows } = await pool.query("SELECT ydoc FROM boards WHERE id = $1", [id]);
    doc = new Y.Doc();
    if (rows[0]?.ydoc) Y.applyUpdate(doc, new Uint8Array(rows[0].ydoc));
  }
  return [...doc.getMap(ELEMENTS).values()];
}

async function drawing(request, id, hocuspocus) {
  const options = optionsFromEnv();
  if (options.production && !options.proxySecret) throw new DrawError("Not found", 404);
  const who = cameThroughGateway(request.headers, options.proxySecret) ? identify(request.headers, options) : null;
  if (!who || !UUID.test(id)) throw new DrawError("Not found", 404);
  const { rows } = await pool.query(ACCESS_SQL, [id, who.email]);
  const role = roleFrom(rows[0], who.email);
  if (!role) throw new DrawError("Not found", 404);
  const write = request.method === "POST";
  if (!write && request.method !== "GET") throw new DrawError("Not found", 404);
  if (write && RANK[role] < RANK.editor) throw new DrawError("You can only view this board", 403);
  const input = write ? await bodyOf(request) : null;
  return inTurn(id, async () => {
    const now = await elementsNow(id, hocuspocus);
    if (!write) return read(now);
    draw(now, input, who.name);
    const connection = await hocuspocus.openDirectConnection(id, { email: who.email, role });
    try {
      let done;
      await connection.transact((doc) => doc.transact(() => {
        const elements = doc.getMap(ELEMENTS);
        const { changed, ...summary } = draw(elements.values(), input, who.name);
        for (const el of changed) elements.set(el.id, JSON.stringify(el));
        done = summary;
      }));
      return done;
    } finally {
      await connection.disconnect();
      await new Promise(setImmediate);
    }
  });
}

const PORT = Number(process.env.COLLAB_PORT || 3751);

const server = new Hocuspocus({
  port: PORT,
  // Localhost in development; in the container the gateway reaches us over the compose network.
  address: process.env.COLLAB_ADDRESS || "127.0.0.1",
  // Save at most every 2 s while people draw, and at least every 10 s.
  debounce: 2000,
  maxDebounce: 10000,
  quiet: true,

  async onRequest({ request, response, instance }) {
    const path = DRAWING.exec(request.url ?? "");
    if (!path) return;
    let status = 200, out;
    try {
      out = await drawing(request, path[1], instance);
    } catch (e) {
      status = e instanceof DrawError ? e.status : 500;
      out = { error: e instanceof DrawError ? e.message : "Something went wrong" };
      if (status === 500) console.error("[whiteboard] drawing", e);
    }
    response.writeHead(status, { "content-type": "application/json" });
    response.end(JSON.stringify(out));
    return Promise.reject();
  },

  async onConnect({ requestHeaders, requestParameters, documentName, connection }) {
    const ticket = requestParameters?.get("ticket");
    if (ticket) {
      const guest = await guestFor(ticket);
      if (!guest || !UUID.test(documentName) || !(await pool.query(GUEST_BOARD_SQL, [documentName, guest.source])).rowCount) throw new Error("forbidden");
      return { email: guest.email, role: "editor", ticket };
    }
    const who = identify(requestHeaders || {}, optionsFromEnv());
    if (!who) throw new Error("unauthenticated");
    if (!UUID.test(documentName)) throw new Error("forbidden");
    const { rows } = await pool.query(ACCESS_SQL, [documentName, who.email]);
    const role = roleFrom(rows[0], who.email);
    if (!role) throw new Error("forbidden");
    if (RANK[role] < RANK.editor) connection.readOnly = true;
    return { email: who.email, role };
  },

  // Images are kept in the board itself; one too large to keep is taken out again.
  async onChange({ document }) {
    const files = document.getMap(FILES);
    for (const [id, json] of files.entries()) {
      if (typeof json === "string" && json.length > MAX_FILE_CHARS) files.delete(id);
    }
  },

  async onLoadDocument({ documentName, document }) {
    // Apply the saved state onto the document Hocuspocus provides (a returned update would not
    // be applied), so the board survives a restart with nobody connected.
    const { rows } = await pool.query("SELECT ydoc FROM boards WHERE id = $1", [documentName]);
    if (rows[0]?.ydoc) Y.applyUpdate(document, new Uint8Array(rows[0].ydoc));
    return document;
  },

  async onStoreDocument({ documentName, document, context }) {
    const state = Buffer.from(Y.encodeStateAsUpdate(document));
    const { text, count } = sceneSummary(document.getMap(ELEMENTS).values());
    await pool.query(
      `UPDATE boards SET ydoc = $2, text = $3, element_count = $4, modified_at = now(), modified_by = COALESCE($5, modified_by)
       WHERE id = $1`,
      [documentName, state, text, count, context?.email ?? null],
    );
  },
});

async function checkGuests() {
  const open = [...server.documents.values()].flatMap((d) => d.getConnections()).filter((c) => c.context?.ticket);
  const checks = new Map();
  for (const c of open) {
    const { ticket } = c.context;
    if (!checks.has(ticket)) checks.set(ticket, guestFor(ticket).then((g) => !!g, () => true));
    if (!(await checks.get(ticket))) c.close({ code: 4403, reason: "forbidden" });
  }
}
setInterval(() => void checkGuests().catch((e) => console.error("[whiteboard] guests", e.message)), Number(process.env.GUEST_CHECK_MS) || 15000).unref();

server.listen().then(() => {
  console.log(`Synergy Whiteboard collaboration server on ${process.env.COLLAB_ADDRESS || "127.0.0.1"}:${PORT}`);
});
