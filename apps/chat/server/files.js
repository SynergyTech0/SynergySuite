const express = require('express');
const { createHash } = require('node:crypto');
const { Readable, Transform } = require('node:stream');
const { pipeline } = require('node:stream/promises');
const db = require('./db');
const { appUrl } = require('@synergy/config');

const wrap = fn => (req, res, next) => fn(req, res).catch(next);
const fail = (status, message) => Object.assign(new Error(message), { status });
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const maxBytes = () => (Number(process.env.CHAT_MAX_FILE_MB) || 250) * 1024 * 1024;
const PASS = ['content-type', 'content-length', 'content-range', 'accept-ranges', 'content-disposition', 'content-security-policy',
  'x-content-type-options', 'cross-origin-resource-policy', 'cache-control', 'etag'];

function driveUrl(env = process.env) {
  const u = env.DRIVE_INTERNAL_URL || (env.NODE_ENV === 'production' ? 'http://drive:3180' : 'http://localhost:3180');
  return u.replace(/\/+$/, '');
}

async function drive(who, method, path, opts = {}) {
  const headers = { ...opts.headers };
  if (who) {
    headers['x-auth-request-email'] = who.email;
    if (/^[\x20-\x7e]+$/.test(who.name || '')) headers['x-auth-request-preferred-username'] = who.name;
    headers['x-auth-request-user'] = who.email;
  }
  if (process.env.PROXY_SHARED_SECRET) headers['x-proxy-auth-secret'] = process.env.PROXY_SHARED_SECRET;
  try {
    return await fetch(`${driveUrl()}${path}`, { method, headers, body: opts.body, duplex: 'half', redirect: 'manual', signal: opts.signal });
  } catch (e) {
    if (opts.signal?.aborted && opts.signal.reason?.status) throw opts.signal.reason;
    throw fail(502, 'Drive didn’t answer. Try again in a moment.');
  }
}

async function wanted(channelId) {
  const ch = (await db.q('SELECT id, kind, name, drive_library, drive_synced FROM channels WHERE id = $1', [channelId])).rows[0];
  if (!ch) throw fail(404, 'not found');
  const people = (await db.q(
    `SELECT DISTINCT u.email, u.name, u.is_app FROM users u
      WHERE u.id IN (SELECT user_id FROM channel_members WHERE channel_id = $1)
         OR u.id IN (SELECT user_id FROM channel_hooks WHERE channel_id = $1) ORDER BY u.email`, [channelId])).rows;
  const name = ch.kind === 'dm' ? `${people.filter(p => !p.is_app).map(p => p.name).join(' and ')} (chat files)` : `${ch.name} (chat files)`;
  const body = JSON.stringify({ name: name.slice(0, 200), members: people.map(p => ({ email: p.email, role: 'editor' })) });
  return { library: ch.drive_library, synced: ch.drive_synced, body, mark: createHash('sha256').update(body).digest('hex') };
}

const locks = new Map();
function inTurn(channelId, fn) {
  const run = (locks.get(channelId) || Promise.resolve()).then(fn);
  const settled = run.catch(() => {});
  locks.set(channelId, settled);
  settled.then(() => { if (locks.get(channelId) === settled) locks.delete(channelId); });
  return run;
}

const sync = channelId => inTurn(Number(channelId), async () => {
  const w = await wanted(channelId);
  if (w.library && w.synced === w.mark) return w.library;
  const r = await drive(null, 'PUT', `/api/svc/libraries/chat:${Number(channelId)}`, {
    headers: { 'content-type': 'application/json' }, body: w.body, signal: AbortSignal.timeout(10000),
  });
  const out = await r.json().catch(() => null);
  if (!r.ok || !out?.id) throw fail(502, 'Drive couldn’t open this channel’s files.');
  await db.q('UPDATE channels SET drive_library = $2, drive_synced = $3 WHERE id = $1', [channelId, out.id, w.mark]);
  return out.id;
});

async function changed(channelId) {
  try {
    const c = (await db.q('SELECT drive_library FROM channels WHERE id = $1', [channelId])).rows[0];
    if (c?.drive_library) await sync(channelId);
  } catch (e) { console.error('[chat] drive members', e.message); }
}

async function drop(channelId) {
  const c = (await db.q('SELECT drive_library FROM channels WHERE id = $1', [channelId])).rows[0];
  if (!c?.drive_library) return;
  const r = await drive(null, 'DELETE', `/api/svc/libraries/chat:${Number(channelId)}`, { signal: AbortSignal.timeout(10000) });
  if (!r.ok) throw fail(502, 'Drive couldn’t close this channel’s files. Try again in a moment.');
}

async function sweep() {
  for (const c of (await db.q('SELECT id FROM channels WHERE drive_library IS NOT NULL')).rows) {
    const w = await wanted(c.id);
    if (w.synced !== w.mark) await sync(c.id);
  }
}
function start(everyMs = 60000) {
  setInterval(() => sweep().catch(e => console.error('[chat] drive members', e.message)), everyMs).unref();
}

const sizeOf = n => n < 1024 * 1024 ? `${Math.max(1, Math.round(n / 1024))} KB` : `${(n / 1048576).toFixed(1)} MB`;
const cleanFileName = raw => {
  const name = String(raw ?? '').split(/[\\/]/).pop().replace(/[\u0000-\u001f\u007f\u200b-\u200f\u202a-\u202e\u2066-\u2069\ufeff]/g, '').trim();
  const dot = name.lastIndexOf('.');
  const ext = dot > 0 ? name.slice(dot).slice(0, 20) : '';
  return (dot > 0 ? name.slice(0, dot) : name).slice(0, 180 - ext.length) + ext;
};
const messageFor = (f, text) => `📎 [${f.name.replace(/\[/g, '(').replace(/\]/g, ')')}](${f.url}) · ${sizeOf(f.size)}${text ? `\n${text}` : ''}`;

async function store(who, channelId, rawName, stream, declared) {
  const name = cleanFileName(rawName);
  if (!name) throw fail(400, 'Give the file a name.');
  const max = maxBytes();
  const tooBig = () => fail(413, `Files can be up to ${Math.round(max / 1048576)} MB.`);
  if (declared > max) throw tooBig();
  const library = await sync(channelId);
  const stop = new AbortController();
  let size = 0;
  const meter = new Transform({
    transform(chunk, _enc, done) {
      size += chunk.length;
      if (size > max) { stop.abort(tooBig()); return done(tooBig()); }
      done(null, chunk);
    },
  });
  const piped = pipeline(stream, meter).catch(e => stop.abort(e.status ? e : fail(400, 'The upload was cut off.')));
  const r = await drive(who, 'PUT', `/api/upload?library=${library}&keepBoth=1&path=${encodeURIComponent(name)}`, {
    headers: { 'content-type': 'application/octet-stream' }, body: Readable.toWeb(meter), signal: stop.signal,
  });
  await piped;
  const out = await r.json().catch(() => null);
  if (!r.ok || !out?.id) throw fail(r.status === 413 ? 413 : r.status === 400 ? 400 : 502, out?.error || 'Drive didn’t take the file.');
  if (!size) throw fail(400, 'That file is empty.');
  return { id: out.id, name: out.name, size, url: `${appUrl('drive')}/?library=${library}&preview=${out.id}` };
}

const router = express.Router();

router.post('/channels/:id/files', wrap(async (req, res) => {
  const chId = Number(req.params.id);
  if (!chId || !await db.isMember(chId, req.user.id)) throw fail(403, 'not a member');
  await db.openChannel(chId);
  if (!req.is('application/octet-stream')) throw fail(415, 'Send the file itself, as application/octet-stream.');
  const f = await store(req.user, chId, req.query.name, req, Number(req.headers['content-length']) || 0);
  res.json({ ...f, body: messageFor(f) });
}));

router.get('/channels/:id/files/:file', wrap(async (req, res) => {
  const chId = Number(req.params.id);
  if (!chId || !await db.isMember(chId, req.user.id)) throw fail(403, 'not a member');
  if (!UUID.test(req.params.file)) throw fail(404, 'not found');
  const stop = new AbortController();
  res.on('close', () => stop.abort());
  const headers = {};
  for (const h of ['range', 'if-none-match']) if (req.headers[h]) headers[h] = req.headers[h];
  const get = () => drive(req.user, 'GET', `/api/items/${req.params.file}/content?inline=1`, { headers, signal: stop.signal });
  let r = await get();
  if (r.status === 404 || r.status === 403) {
    const w = await wanted(chId);
    if (w.library && w.synced !== w.mark) { await sync(chId); r = await get(); }
  }
  if (r.status >= 400 && r.status !== 416) throw fail(r.status === 404 || r.status === 403 ? 404 : 502, 'That file isn’t in Drive any more.');
  res.status(r.status);
  for (const h of PASS) if (r.headers.get(h)) res.setHeader(h, r.headers.get(h));
  if (!r.body) return res.end();
  await pipeline(Readable.fromWeb(r.body), res).catch(() => {});
}));

router.use((err, req, res, next) => {
  if (!err.status) return next(err);
  if (res.headersSent) return res.destroy();
  if (!req.readableEnded) res.set('Connection', 'close');
  res.status(err.status).json({ error: err.message });
});

module.exports = { router, store, messageFor, sync, changed, drop, start, sweep, cleanFileName };
