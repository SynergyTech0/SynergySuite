const express = require('express');
const { createHash } = require('node:crypto');
const db = require('./db');
const hub = require('./ws');
const compliance = require('./compliance');

const wrap = fn => (req, res, next) => fn(req, res).catch(next);
const fail = (status, message) => Object.assign(new Error(message), { status });
const MAX_BODY_CHARS = 8000;

const trim = u => u.replace(/\/+$/, '');
const loopUrl = (env = process.env) => trim(env.LOOP_INTERNAL_URL || (env.NODE_ENV === 'production' ? 'http://loop:3770' : 'http://localhost:3770'));
const collabUrl = (env = process.env) => trim(env.LOOP_COLLAB_INTERNAL_URL || (env.NODE_ENV === 'production' ? 'http://loop-collab:3771' : 'http://localhost:3771'));
const headerName = name => String(name || '').normalize('NFKD').replace(/[^\x20-\x7e]/g, '').trim() || 'Agent';

async function ask(base, method, path, { who, body } = {}) {
  const headers = { 'content-type': 'application/json' };
  if (process.env.PROXY_SHARED_SECRET) headers['x-proxy-auth-secret'] = process.env.PROXY_SHARED_SECRET;
  if (who) Object.assign(headers, { 'x-auth-request-email': who.email, 'x-auth-request-preferred-username': headerName(who.name) });
  let res;
  try {
    res = await fetch(`${base}${path}`, { method, headers, body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(15000) });
  } catch {
    throw fail(502, 'The canvas didn’t answer. Try again in a moment.');
  }
  const data = await res.json().catch(() => null);
  if (!res.ok || !data) throw fail(data?.error && res.status < 500 ? res.status : 502, data?.error || 'The canvas didn’t answer. Try again in a moment.');
  return data;
}

async function wanted(channelId) {
  const ch = (await db.q('SELECT id, kind, name, created_by, archived_at, canvas_url, canvas_synced, canvas_edit FROM channels WHERE id = $1', [channelId])).rows[0];
  if (!ch) throw fail(404, 'not found');
  const people = (await db.q(
    `SELECT DISTINCT u.id, u.email, u.name, u.is_app, u.is_guest FROM users u
      WHERE u.id IN (SELECT user_id FROM channel_members WHERE channel_id = $1)
         OR u.id IN (SELECT user_id FROM channel_hooks WHERE channel_id = $1) ORDER BY u.email`, [channelId])).rows;
  const edits = p => !p.is_guest && !ch.archived_at && (ch.canvas_edit !== 'managers' || Number(p.id) === Number(ch.created_by));
  const title = ch.kind === 'dm' ? `${people.filter(p => !p.is_app).map(p => p.name).join(', ')} (canvas)` : `#${ch.name} canvas`;
  const body = { source: `chat:${ch.id}`, title: title.slice(0, 120), people: people.map(p => ({ email: p.email, name: p.name, role: edits(p) ? 'editor' : 'viewer' })) };
  return { ch, people, body, mark: createHash('sha256').update(JSON.stringify(body)).digest('hex') };
}

const turns = new Map();
function inTurn(channelId, fn) {
  const run = (turns.get(channelId) || Promise.resolve()).then(fn);
  const settled = run.catch(() => {});
  turns.set(channelId, settled);
  settled.then(() => { if (turns.get(channelId) === settled) turns.delete(channelId); });
  return run;
}

const sync = channelId => inTurn(Number(channelId), async () => {
  const w = await wanted(channelId);
  if (w.ch.canvas_url && w.ch.canvas_synced === w.mark) return w.ch.canvas_url;
  const out = await ask(loopUrl(), 'PUT', '/api/svc/canvases', { body: w.body });
  if (!out.url) throw fail(502, 'The canvas didn’t answer. Try again in a moment.');
  await db.q('UPDATE channels SET canvas_url = $2, canvas_synced = $3 WHERE id = $1', [channelId, out.url, w.mark]);
  return out.url;
});

async function changed(channelId) {
  try {
    const c = (await db.q('SELECT canvas_url FROM channels WHERE id = $1', [channelId])).rows[0];
    if (c?.canvas_url) await sync(channelId);
  } catch (e) { console.error('[chat] canvas members', e.message); }
}

async function drop(channelId) {
  const c = (await db.q('SELECT canvas_url FROM channels WHERE id = $1', [channelId])).rows[0];
  if (c?.canvas_url) await ask(loopUrl(), 'DELETE', `/api/svc/canvases?source=chat:${Number(channelId)}`);
}

async function sweep() {
  for (const c of (await db.q('SELECT id FROM channels WHERE canvas_url IS NOT NULL')).rows) {
    try {
      const w = await wanted(c.id);
      if (w.ch.canvas_synced !== w.mark) await sync(c.id);
    } catch (e) { console.error('[chat] canvas members', e.message); }
  }
}
function start(everyMs = 60000) {
  setInterval(() => sweep().catch(e => console.error('[chat] canvas members', e.message)), everyMs).unref();
}

async function content(channelId, who, edit) {
  const url = await sync(channelId);
  const out = await ask(collabUrl(), edit ? 'POST' : 'GET', `/svc/pages/${url.split('/').pop()}/content`, { who, body: edit });
  return { ...out, url };
}

const EDIT = ['add', 'under', 'replace', 'with', 'check', 'uncheck'];
const editOf = b => Object.fromEntries(EDIT.filter(k => b?.[k] != null).map(k => [k, b[k]]));
const checkEdit = (user, channelId, edit, override) =>
  compliance.checkMessageDlp(user, { channelId: Number(channelId), text: Object.values(edit).flat().join('\n'), what: 'Canvas change', override });

const router = express.Router();

async function here(req) {
  const id = Number(req.params.id);
  if (!id || !await db.isMember(id, req.user.id)) throw fail(403, 'not a member');
  return id;
}

router.get('/channels/:id/canvas', wrap(async (req, res) => {
  const id = await here(req);
  const url = await sync(id);
  const { ch } = await wanted(id);
  const manager = ch.kind !== 'dm' && Number(ch.created_by) === Number(req.user.id);
  res.json({ url, edit: ch.canvas_edit === 'managers' ? 'managers' : 'everyone', canManage: manager && !ch.archived_at });
}));

router.patch('/channels/:id/canvas', wrap(async (req, res) => {
  const id = await here(req);
  await db.openChannel(id);
  const { edit } = req.body || {};
  if (!['everyone', 'managers'].includes(edit)) throw fail(400, 'Choose who can change the canvas.');
  const own = (await db.q(`SELECT 1 FROM channels WHERE id = $1 AND kind <> 'dm' AND created_by = $2`, [id, req.user.id])).rows[0];
  if (!own) throw fail(403, 'Only the person who created this channel can choose who changes its canvas.');
  await db.q('UPDATE channels SET canvas_edit = $2 WHERE id = $1', [id, edit]);
  await sync(id);
  hub.broadcastChannel(id, { type: 'channel.changed', channelId: id });
  res.json({ edit });
}));

router.get('/channels/:id/canvas/content', wrap(async (req, res) => {
  const out = await content(await here(req), req.user);
  res.json(req.user.is_guest ? { title: out.title, markdown: out.markdown, modifiedAt: out.modifiedAt } : out);
}));

router.post('/channels/:id/canvas/content', wrap(async (req, res) => {
  const id = await here(req);
  await db.openChannel(id);
  const edit = editOf(req.body);
  const dlp = await checkEdit(req.user, id, edit, req.body?.dlpOverride);
  if (dlp.refuse) return res.status(dlp.refuse.status).json(dlp.refuse.body);
  const out = await content(id, req.user, edit);
  dlp.report();
  res.json(out);
}));

const service = express.Router();
service.use((req, res, next) => require('./teams').fromSuiteServer(req) ? next() : res.status(404).json({ error: 'Not found' }));

service.post('/mentions', wrap(async (req, res) => {
  const { source, by, mentions } = req.body || {};
  const id = Number(/^chat:(\d{1,15})$/.exec(String(source || ''))?.[1]);
  if (!id) throw fail(400, 'bad source');
  const { ch, people } = await wanted(id);
  const author = people.find(p => p.email === by);
  const told = new Map();
  for (const m of Array.isArray(mentions) ? mentions.slice(0, 50) : []) {
    const p = people.find(x => x.email === m?.email);
    if (p && p !== author && !told.has(p.id)) told.set(p.id, { name: p.name, text: String(m.text || '').replace(/\s+/g, ' ').trim().slice(0, 300) });
  }
  if (!author || !told.size || ch.archived_at || !ch.canvas_url) return res.json({ posted: false });
  const names = [...told.values()].map(t => `@${t.name}`);
  const quotes = [...new Set([...told.values()].map(t => t.text).filter(Boolean))].map(t => `> ${t}`);
  const line = `${names.join(' ')} in the [canvas](${ch.canvas_url})`;
  const full = [line, ...quotes].join('\n').slice(0, MAX_BODY_CHARS);
  let dlp = await compliance.checkMessageDlp(author, { channelId: id, text: full, what: 'Canvas mention' });
  const body = dlp.refuse ? line.slice(0, MAX_BODY_CHARS) : full;
  if (dlp.refuse) dlp = null;
  const { rows } = await db.q('INSERT INTO messages (channel_id, user_id, body) VALUES ($1,$2,$3) RETURNING id', [id, author.id, body]);
  dlp?.report(rows[0].id);
  hub.broadcastChannel(id, { type: 'message.new', message: await require('./api').messageRow(rows[0].id) });
  require('./hooks').dispatch(rows[0].id);
  res.json({ posted: true });
}));

for (const r of [router, service]) {
  r.use((err, req, res, next) => {
    if (!err.status) return next(err);
    res.status(err.status).json({ error: err.message });
  });
}

module.exports = { router, service, sync, changed, drop, sweep, start, content, editOf, checkEdit, wanted };
