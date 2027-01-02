// Loop's live collaboration server. Hocuspocus (MIT) speaks the Yjs sync protocol over WebSocket,
// so everyone on a page or component sees each other's changes as they type, wherever the
// component is shown: its page, its own window, or a Chat message.
//
// Documents are named "page:<id>" and "component:<id>". The whole Yjs document is saved to
// Postgres, along with its plain text for search and eDiscovery.
//
// Access: the gateway signs people in before the WebSocket reaches us and passes their identity
// on the upgrade request; each connection gets the person's role on that page or component
// (lib/access.mjs, the same rules as the web app). People who can only view are connected
// read-only; anyone else is refused.
import { Hocuspocus } from "@hocuspocus/server";
import * as Y from "yjs";
import pg from "pg";
import { cameThroughGateway, identify, optionsFromEnv } from "@synergy/identity";
import { canEdit, documentRole, pageRole, parseDocName } from "../lib/access.mjs";
import { CanvasError, applyEdit, mentionsIn, readEdit, toMarkdown } from "../lib/canvas-text.mjs";
import { docText } from "../lib/ydoc.mjs";

const pool = new pg.Pool({
  connectionString: process.env.DATABASE_URL ?? "postgres://postgres@127.0.0.1:5499/loop",
  max: 8,
});
const q = async (text, params) => (await pool.query(text, params)).rows;

const PORT = Number(process.env.COLLAB_PORT || 3771);
const VERSION_MINUTES = Number(process.env.LOOP_VERSION_MINUTES || 10);
const VERSIONS_KEPT = 100;
const RECHECK_MS = Number(process.env.LOOP_RECHECK_MS || 15000);
const CHAT_URL = (process.env.CHAT_INTERNAL_URL || (process.env.NODE_ENV === "production" ? "http://chat:3080" : "http://localhost:3080")).replace(/\/+$/, "");
const CONTENT = /^\/svc\/pages\/([0-9a-f-]{36})\/content$/i;
const MAX_BODY = 1024 * 1024;

const saved = new WeakMap();
const mentioners = new WeakMap();
const fresh = new WeakSet();
const snapshotOf = (doc) => Buffer.from(Y.encodeSnapshotV2(Y.snapshot(doc)));

async function bodyOf(request) {
  const parts = [];
  let size = 0;
  for await (const part of request) {
    size += part.length;
    if (size > MAX_BODY) throw new CanvasError("That is too much to add at once", 413);
    parts.push(part);
  }
  try {
    return JSON.parse(Buffer.concat(parts).toString("utf8"));
  } catch {
    throw new CanvasError("Send JSON");
  }
}

async function docNow(name, id, hocuspocus) {
  await hocuspocus.loadingDocuments.get(name);
  const open = hocuspocus.documents.get(name);
  if (open) return open;
  const doc = new Y.Doc();
  const [row] = await q("SELECT ydoc FROM pages WHERE id = $1", [id]);
  if (row?.ydoc) Y.applyUpdate(doc, new Uint8Array(row.ydoc));
  return doc;
}

const membersOf = (pageId) => q("SELECT m.email, m.name FROM workspace_members m JOIN pages p ON p.workspace_id = m.workspace_id WHERE p.id = $1", [pageId]);

async function content(request, id, hocuspocus) {
  const options = optionsFromEnv();
  if (options.production && !options.proxySecret) throw new CanvasError("Not found", 404);
  const who = cameThroughGateway(request.headers, options.proxySecret) ? identify(request.headers, options) : null;
  const role = who ? await pageRole(q, id, who.email) : null;
  const write = request.method === "POST";
  if (!role || (!write && request.method !== "GET")) throw new CanvasError("Not found", 404);
  if (write && !canEdit(role)) throw new CanvasError("You can read this canvas but not change it", 403);
  const name = `page:${id.toLowerCase()}`;
  const answer = async () => {
    const [page] = await q("SELECT title, modified_at, modified_by FROM pages WHERE id = $1", [id]);
    return { title: page.title, markdown: toMarkdown(await docNow(name, id, hocuspocus)), modifiedAt: page.modified_at, modifiedBy: page.modified_by };
  };
  if (!write) return answer();
  const edit = readEdit(await bodyOf(request));
  const people = await membersOf(id);
  const context = { email: who.email, role };
  const connection = await hocuspocus.openDirectConnection(name, context);
  try {
    await connection.transact((doc) => {
      const trial = new Y.Doc();
      Y.applyUpdate(trial, Y.encodeStateAsUpdate(doc));
      applyEdit(trial, edit, people);
      doc.transact(() => applyEdit(doc, edit, people), { context });
    });
    return await answer();
  } finally {
    await connection.disconnect();
    await new Promise(setImmediate);
  }
}

async function keepVersion(pageId, state, text, by, startNew) {
  const [last] = await q("SELECT id, editors, size, now() - started_at > $2::int * interval '1 second' AS old FROM page_versions WHERE page_id = $1 ORDER BY id DESC LIMIT 1",
    [pageId, Math.round(VERSION_MINUTES * 60)]);
  const lost = last ? last.size - text.length : 0;
  const same = last && !last.old && !startNew && (!by || last.editors.includes(by) || !last.editors.length) && !(lost > 40 && lost > last.size / 5);
  if (same) {
    await q("UPDATE page_versions SET ydoc = $2, saved_at = now(), editors = $3::text[], size = $4 WHERE id = $1",
      [last.id, state, by && !last.editors.includes(by) ? [...last.editors, by] : last.editors, Math.max(last.size, text.length)]);
    return;
  }
  await q("INSERT INTO page_versions (page_id, ydoc, editors, size) VALUES ($1, $2, $3::text[], $4)", [pageId, state, by ? [by] : [], text.length]);
  const old = await q("SELECT id FROM page_versions WHERE page_id = $1 ORDER BY id DESC OFFSET $2", [pageId, VERSIONS_KEPT]);
  if (old.length) await q("DELETE FROM page_versions WHERE page_id = $1 AND id <= $2", [pageId, old[0].id]);
}

async function tellMentioned(pageId, document, fallback) {
  const found = mentionsIn(document);
  if (!found.length) return;
  const [page] = await q("SELECT p.notified, p.title, w.source FROM pages p JOIN workspaces w ON w.id = p.workspace_id WHERE p.id = $1", [pageId]);
  if (!page?.source) return;
  const told = new Set(page.notified ?? []);
  const news = found.filter((m, i) => !told.has(m.mid) && found.findIndex((x) => x.mid === m.mid) === i);
  if (!news.length) return;
  const members = new Set((await membersOf(pageId)).map((m) => m.email));
  const by = new Map();
  for (const m of news) {
    const author = mentioners.get(document)?.get(m.mid) ?? fallback;
    if (author && members.has(m.email) && m.email !== author) by.set(author, [...(by.get(author) ?? []), { email: m.email, text: m.text }]);
  }
  for (const [author, mentions] of by) {
    const secret = process.env.PROXY_SHARED_SECRET;
    const res = await fetch(`${CHAT_URL}/api/svc/canvas/mentions`, {
      method: "POST",
      headers: { "content-type": "application/json", ...(secret ? { "x-proxy-auth-secret": secret } : {}) },
      body: JSON.stringify({ source: page.source, page: pageId, title: page.title, by: author, mentions }),
      signal: AbortSignal.timeout(10000),
    });
    if (!res.ok) throw new Error(`Chat answered ${res.status}`);
  }
  await q("UPDATE pages SET notified = COALESCE(notified, '{}'::text[]) || $2::text[] WHERE id = $1", [pageId, news.map((m) => m.mid)]);
}

function watchMentions(document) {
  const who = new Map();
  mentioners.set(document, who);
  const look = (node, email) => {
    if (!(node instanceof Y.XmlElement)) return;
    const mid = node.nodeName === "mention" && node.getAttribute("mid");
    if (mid && !who.has(mid)) who.set(mid, email);
    for (const c of node.toArray()) look(c, email);
  };
  document.getXmlFragment("default").observeDeep((events, transaction) => {
    const email = transaction.origin?.context?.email;
    if (!email) return;
    for (const e of events) for (const item of e.changes.added) for (const node of item.content.getContent()) look(node, email);
  });
}

async function recheckAccess(hocuspocus) {
  for (const [name, document] of hocuspocus.documents) {
    for (const connection of document.getConnections()) {
      const email = connection.context?.email;
      if (!email) continue;
      const role = await documentRole(q, name, email);
      if (!role) connection.close({ code: 4403, reason: "forbidden" });
      else connection.readOnly = !canEdit(role);
    }
  }
}

const server = new Hocuspocus({
  port: PORT,
  // Localhost in development; the container sets COLLAB_ADDRESS=0.0.0.0 so the gateway can reach it.
  address: process.env.COLLAB_ADDRESS || "127.0.0.1",
  // Save at most every two seconds while people type, and at once when the last one leaves.
  debounce: 2000,
  maxDebounce: 10000,

  async onRequest({ request, response, instance }) {
    const path = CONTENT.exec(request.url ?? "");
    if (!path) return;
    let status = 200;
    let out;
    try {
      out = await content(request, path[1], instance);
    } catch (e) {
      status = e instanceof CanvasError ? e.status : 500;
      out = { error: e instanceof CanvasError ? e.message : "Something went wrong" };
      if (status === 500) console.error("[loop] canvas", e);
    }
    response.writeHead(status, { "content-type": "application/json" });
    response.end(JSON.stringify(out));
    return Promise.reject();
  },

  async onConnect({ requestHeaders, documentName, connection }) {
    const who = identify(requestHeaders || {}, optionsFromEnv());
    if (!who) throw new Error("unauthenticated");
    if (!parseDocName(documentName)) throw new Error("forbidden");
    const role = await documentRole(q, documentName, who.email);
    if (!role) throw new Error("forbidden");
    if (!canEdit(role)) connection.readOnly = true;
    return { email: who.email, role };
  },

  async onLoadDocument({ documentName, document }) {
    const d = parseDocName(documentName);
    const table = d.kind === "page" ? "pages" : "components";
    const [row] = await q(`SELECT ydoc FROM ${table} WHERE id = $1`, [d.id]);
    if (row?.ydoc) Y.applyUpdate(document, new Uint8Array(row.ydoc));
    saved.set(document, snapshotOf(document));
    if (d.kind === "page") watchMentions(document);
    return document;
  },

  async onStateless({ connection, document, payload }) {
    if (payload === "keep-version" && !connection.readOnly) fresh.add(document);
  },

  async onStoreDocument({ documentName, document, context }) {
    const d = parseDocName(documentName);
    const snapshot = snapshotOf(document);
    if (saved.get(document)?.equals(snapshot)) return;
    const state = Buffer.from(Y.encodeStateAsUpdate(document));
    const by = context?.email ?? null;
    if (d.kind === "page") {
      const { text, embeds } = docText(document, "page");
      await q(
        `UPDATE pages SET ydoc = $2, text = $3, embeds = $4::uuid[], modified_at = now(), modified_by = COALESCE($5, modified_by)
         WHERE id = $1`,
        [d.id, state, text, embeds, by],
      );
      await keepVersion(d.id, state, text, by, fresh.delete(document));
      await tellMentioned(d.id, document, by).catch((e) => console.error("[loop] mentions", e.message));
    } else {
      const [c] = await q("SELECT kind FROM components WHERE id = $1", [d.id]);
      if (!c) return;
      const { text } = docText(document, c.kind);
      await q(
        `UPDATE components SET ydoc = $2, text = $3, modified_at = now(), modified_by = COALESCE($4, modified_by) WHERE id = $1`,
        [d.id, state, text, by],
      );
    }
    saved.set(document, snapshot);
  },
});

setInterval(() => recheckAccess(server).catch((e) => console.error("[loop] access", e.message)), RECHECK_MS).unref();

server.listen().then(() => {
  console.log(`Loop collaboration server on ${process.env.COLLAB_ADDRESS || "127.0.0.1"}:${PORT}`);
});
