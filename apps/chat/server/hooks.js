const express = require('express');
const { createHash, createHmac, randomBytes, randomUUID } = require('node:crypto');
const db = require('./db');
const hub = require('./ws');
const compliance = require('./compliance');
const outbound = require('./outbound');
const files = require('./files');
const whiteboard = require('./whiteboard');
const canvas = require('./canvas');
const { appUrl } = require('@synergy/config');

const wrap = fn => (req, res, next) => fn(req, res).catch(next);
const messageRow = id => require('./api').messageRow(id);
const fail = (status, message) => Object.assign(new Error(message), { status });
const sha = s => createHash('sha256').update(s).digest('hex');
const plain = s => String(s ?? '').replace(/[\[\]*`~_]/g, '').replace(/\s+/g, ' ').trim();

const PER_MINUTE = 60;
const AGENT_TURNS = Number(process.env.CHAT_WEBHOOK_AGENT_TURNS) || 20;
const MAX_FAILURES = 20;
const MAX_HOOKS = 25;
const RETRY_MS = String(process.env.CHAT_WEBHOOK_RETRY_MS || '1000,5000,25000').split(',').map(Number);

const HOOK = `SELECT h.*, u.name, c.name AS channel_name, c.workspace_id, cu.email AS creator_email,
    EXISTS (SELECT 1 FROM channel_members cm WHERE cm.channel_id = h.channel_id AND cm.user_id = h.created_by) AS here
  FROM channel_hooks h JOIN users u ON u.id = h.user_id JOIN channels c ON c.id = h.channel_id JOIN users cu ON cu.id = h.created_by`;

const publicHook = h => ({
  id: Number(h.id), userId: Number(h.user_id), name: h.name, url: h.out_url, on: h.out_on, hasAuth: !!h.out_auth, paused: h.paused,
  active: h.here, createdBy: Number(h.created_by), lastAt: h.last_at, lastError: h.last_error,
});

async function insert(channelId, userId, body, parentId) {
  const { rows } = await db.q(
    'INSERT INTO messages (channel_id, user_id, parent_id, body) VALUES ($1,$2,$3,$4) RETURNING id', [channelId, userId, parentId || null, body]);
  const message = await messageRow(rows[0].id);
  hub.broadcastChannel(Number(channelId), { type: 'message.new', message });
  return message;
}

async function rootOf(h, thread) {
  if (thread == null || thread === '') return null;
  const id = Number(thread);
  const p = Number.isSafeInteger(id) && (await db.q(
    'SELECT COALESCE(parent_id, id) AS root FROM messages WHERE id = $1 AND channel_id = $2 AND deleted_at IS NULL', [id, h.channel_id])).rows[0];
  if (!p) throw fail(400, 'That thread isn’t in this channel.');
  return Number(p.root);
}

async function allowedHere(h, text, parentId) {
  const dlp = await compliance.checkMessageDlp(
    { id: h.created_by, email: h.creator_email }, { channelId: Number(h.channel_id), text, reply: !!parentId });
  if (dlp.refuse) throw fail(422, 'Your organization’s rules don’t allow that message.');
  return dlp;
}

async function say(h, text, thread) {
  const body = String(text ?? '').slice(0, 8000).trim();
  if (!body) throw fail(400, 'Send JSON with a "text" field.');
  await db.openChannel(h.channel_id);
  const parentId = await rootOf(h, thread);
  const dlp = await allowedHere(h, body, parentId);
  const m = await insert(h.channel_id, h.user_id, body, parentId);
  dlp.report(m.id);
  dispatch(m.id);
  return m;
}

// ---- incoming ----
const recent = new Map();
function tooMany(id, limit = PER_MINUTE) {
  const now = Date.now();
  const w = recent.get(id);
  if (!w || now - w.at > 60000) { recent.set(id, { at: now, n: 1 }); return false; }
  return ++w.n > limit;
}

const incoming = express.Router();
async function caller(req, res) {
  const h = (await db.q(`${HOOK} WHERE h.token_hash = $1`, [sha(req.params.token)])).rows[0];
  if (!h) throw fail(404, 'This webhook address isn’t in use.');
  if (!h.here) throw fail(403, 'The person who added this webhook left the channel.');
  if (tooMany(Number(h.id))) { res.set('Retry-After', '60'); throw fail(429, 'Too many messages. Try again in a minute.'); }
  return h;
}

const emailOf = async h => (await db.q('SELECT email FROM users WHERE id = $1', [h.user_id])).rows[0].email;

async function mayLeave(h, text) {
  if (!(await compliance.policy.dlpSettings()).rules.some(r => r.enabled)) return true;
  const host = h.out_url ? new URL(h.out_url).hostname : 'outside.invalid';
  return (await compliance.policy.checkDlp({ text, recipients: [`webhook@${host}`] })).action === 'allow';
}

incoming.get('/:token/whiteboard', wrap(async (req, res) => {
  const h = await caller(req, res);
  const who = { id: h.user_id, email: await emailOf(h), name: h.name };
  const board = await whiteboard.openBoard(h.channel_id, who);
  const all = await whiteboard.drawing(board, who);
  const view = h.out_url ? all : whiteboard.byAgents(all);
  if (!await mayLeave(h, whiteboard.words(view).join('\n'))) throw fail(422, 'Your organization’s rules don’t allow this whiteboard to be read from outside.');
  res.json({ ...view, url: board.url });
}));

incoming.post('/:token/whiteboard', wrap(async (req, res) => {
  const h = await caller(req, res);
  const input = req.body || {};
  if (input.people && !h.out_url) throw fail(403, 'This webhook can only change what agents drew.');
  await db.openChannel(h.channel_id);
  const dlp = await whiteboard.checkDrawing({ id: h.created_by, email: h.creator_email }, h.channel_id, input);
  if (dlp.refuse) throw fail(422, 'Your organization’s rules don’t allow that drawing.');
  const who = { id: h.user_id, email: await emailOf(h), name: h.name };
  const board = await whiteboard.openBoard(h.channel_id, who);
  const { view: all, ...done } = await whiteboard.drawing(board, who, input);
  dlp.report();
  const view = h.out_url ? all : whiteboard.byAgents(all);
  res.json({ ...done, ...(await mayLeave(h, whiteboard.words(view).join('\n')) ? { view } : {}), url: board.url });
}));

incoming.get('/:token/canvas', wrap(async (req, res) => {
  const h = await caller(req, res);
  if (!h.out_url) throw fail(403, 'This webhook can add to the canvas but not read it.');
  const out = await canvas.content(h.channel_id, { email: await emailOf(h), name: h.name });
  if (!await mayLeave(h, out.markdown)) throw fail(422, 'Your organization’s rules don’t allow this canvas to be read from outside.');
  res.json(out);
}));

incoming.post('/:token/canvas', wrap(async (req, res) => {
  const h = await caller(req, res);
  await db.openChannel(h.channel_id);
  const edit = canvas.editOf(req.body);
  if (!h.out_url && Object.keys(edit).some(k => k !== 'add')) throw fail(403, 'This webhook can only add to the canvas.');
  const dlp = await canvas.checkEdit({ id: h.created_by, email: h.creator_email }, h.channel_id, edit);
  if (dlp.refuse) throw fail(422, 'Your organization’s rules don’t allow that change.');
  const out = await canvas.content(h.channel_id, { email: await emailOf(h), name: h.name }, edit);
  dlp.report();
  res.json(h.out_url && await mayLeave(h, out.markdown) ? out : { ok: true, url: out.url });
}));

incoming.post('/:token', wrap(async (req, res) => {
  const h = await caller(req, res);
  let { text, thread } = req.body || {};
  const name = req.query.name && files.cleanFileName(req.query.name);
  if (name) {
    if (req.is('json')) throw fail(415, 'Send the file with the content type application/octet-stream.');
    thread = req.query.thread;
    await db.openChannel(h.channel_id);
    const caption = String(req.query.text ?? '').slice(0, 7000).trim();
    await allowedHere(h, `${name}\n${caption}`, await rootOf(h, thread));
    text = files.messageFor(await files.store({ email: await emailOf(h), name: h.name }, Number(h.channel_id), name, req, Number(req.headers['content-length']) || 0), caption);
  }
  const m = await say(h, text, thread);
  res.json({ ok: true, id: Number(m.id), thread: Number(m.parent_id || m.id) });
}));
incoming.all('*', (req, res) => res.status(req.method === 'POST' ? 404 : 405).json({ error: 'Send a POST request with JSON like {"text": "Hello"}.' }));
incoming.use((err, req, res, next) => {
  if (!err.status) return next(err);
  if (!req.readableEnded) res.set('Connection', 'close');
  res.status(err.status).json({ error: err.message });
});

// ---- outgoing ----
const escapeRe = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const mentions = (text, name) => new RegExp(`(^|[^\\p{L}\\p{N}_])@${escapeRe(name)}(?![\\p{L}\\p{N}_-])`, 'iu').test(text);

const dispatch = id => { deliverAll(id).catch(e => console.error('[chat] webhooks', e)); };

async function deliverAll(messageId) {
  const m = (await db.q(
    `SELECT m.id, m.channel_id, m.user_id, m.parent_id, m.body, m.created_at, u.name, u.is_app, u.is_guest,
       EXISTS (SELECT 1 FROM users a WHERE a.id = m.user_id AND a.email LIKE 'hook-%@apps.invalid') AS by_hook
     FROM messages m JOIN users u ON u.id = m.user_id WHERE m.id = $1 AND m.deleted_at IS NULL`, [messageId])).rows[0];
  if (!m || m.is_guest) return;
  const hooks = (await db.q(
    `${HOOK} WHERE h.channel_id = $1 AND h.out_url IS NOT NULL AND NOT h.paused AND h.user_id <> $2`, [m.channel_id, m.user_id])).rows.filter(h => h.here);
  if (!hooks.length) return;
  if (m.by_hook) {
    const { n } = (await db.q(
      `SELECT count(*)::int AS n FROM messages x JOIN users u ON u.id = x.user_id AND u.email LIKE 'hook-%@apps.invalid'
        WHERE x.channel_id = $1 AND x.id <= $2 AND x.id > COALESCE(
          (SELECT max(y.id) FROM messages y JOIN users p ON p.id = y.user_id AND NOT p.is_app WHERE y.channel_id = $1 AND y.id <= $2), 0)`,
      [m.channel_id, m.id])).rows[0];
    if (n > AGENT_TURNS) return;
  }
  const root = Number(m.parent_id || m.id);
  const thread = (await db.q(
    `SELECT t.id, t.user_id, t.body, CASE WHEN u.is_guest THEN u.name || ' (guest)' ELSE u.name END AS name FROM messages t JOIN users u ON u.id = t.user_id
      WHERE (t.id = $1 OR t.parent_id = $1) AND t.id < $2 AND t.deleted_at IS NULL ORDER BY t.id DESC LIMIT 20`, [root, m.id])).rows.reverse();
  await Promise.all(hooks.map(async h => {
    const mentioned = mentions(m.body, h.name);
    const inThread = !m.is_app && thread.some(t => Number(t.user_id) === Number(h.user_id));
    if (!mentioned && !inThread && (m.by_hook || h.out_on !== 'all')) return;
    let history = thread.map(t => ({ id: Number(t.id), author: t.name, text: t.body }));
    const to = [`webhook@${new URL(h.out_url).hostname}`];
    const allowed = async text => (await compliance.policy.checkDlp({ text, recipients: to })).action === 'allow';
    if ((await compliance.policy.dlpSettings()).rules.some(r => r.enabled)) {
      if (!await allowed(m.body)) return;
      if (history.length && !await allowed(history.map(t => t.text).join('\n'))) history = [];
    }
    const where = `${appUrl('chat')}/?ws=${h.workspace_id}&channel=${h.channel_id}&msg=${m.id}`;
    await deliver(h, root, {
      event: 'message', id: Number(m.id), thread: root, channel: { id: Number(h.channel_id), name: h.channel_name }, to: h.name,
      author: { id: Number(m.user_id), name: m.name, app: m.is_app }, mentioned, text: m.body, history, createdAt: m.created_at,
      url: m.parent_id ? `${where}&thread=${root}` : where,
    });
  }));
}

async function deliver(h, root, payload) {
  const body = JSON.stringify(payload);
  const delivery = randomUUID();
  let error = null;
  for (let i = 0; ; i++) {
    const time = Math.floor(Date.now() / 1000);
    let again = false;
    try {
      const r = await outbound.send(h.out_url, body, {
        'x-synergy-event': 'message', 'x-synergy-delivery': delivery, 'x-synergy-timestamp': String(time),
        'x-synergy-signature': `sha256=${createHmac('sha256', h.out_secret).update(`${time}.${body}`).digest('hex')}`,
        ...(h.out_auth ? { authorization: h.out_auth } : {}),
      });
      if (r.status >= 200 && r.status < 300) {
        await db.q('UPDATE channel_hooks SET failures = 0, last_at = now(), last_error = NULL WHERE id = $1', [h.id]);
        let text = null;
        try { text = JSON.parse(r.text)?.text; } catch { text = null; }
        const now = typeof text === 'string' && text.trim() && (await db.q(`${HOOK} WHERE h.id = $1`, [h.id])).rows[0];
        if (now?.here) await say(now, text, root).catch(e => { if (!e.status) throw e; });
        return;
      }
      error = `It answered ${r.status}`;
      again = r.status >= 500 || r.status === 429;
    } catch (e) {
      error = plain(e.message).slice(0, 200) || 'It couldn’t be reached';
      again = !!e.retry;
    }
    if (!again || i >= RETRY_MS.length) break;
    await new Promise(r => setTimeout(r, RETRY_MS[i]).unref());
  }
  const row = (await db.q(
    `UPDATE channel_hooks SET failures = failures + 1, last_at = now(), last_error = $2, paused = failures + 1 >= $3
      WHERE id = $1 RETURNING paused, failures`, [h.id, error, MAX_FAILURES])).rows[0];
  if (row?.paused && row.failures === MAX_FAILURES) {
    await insert(h.channel_id, h.user_id, 'I stopped sending messages out because my address kept failing. Turn it on again from this channel’s menu, under Agents and webhooks.');
  }
}

// ---- managing them, in the channel's menu ----
const router = express.Router();

async function channelFor(req) {
  const id = Number(req.params.id);
  if (!id || !await db.isMember(id, req.user.id)) throw fail(403, 'not a member');
  if (['POST', 'PATCH'].includes(req.method)) await db.openChannel(id);
  const ch = (await db.q('SELECT id, kind, name FROM channels WHERE id = $1', [id])).rows[0];
  if (ch.kind === 'dm') throw fail(400, 'Webhooks belong to channels, not direct messages.');
  return ch;
}
async function hookFor(req) {
  const ch = await channelFor(req);
  const h = (await db.q(`${HOOK} WHERE h.id = $1 AND h.channel_id = $2`, [Number(req.params.hook) || 0, ch.id])).rows[0];
  if (!h) throw fail(404, 'That webhook isn’t here any more.');
  return h;
}
const newToken = () => `hk_${randomBytes(32).toString('base64url')}`;
const address = token => `${appUrl('chat')}/hooks/${token}`;

function outOptions(b) {
  const on = b.on === 'all' ? 'all' : 'mention';
  const raw = String(b.url || '').trim();
  if (!raw) return { url: null, on };
  if (raw.length > 2000) throw fail(400, 'That address is too long.');
  return { url: outbound.checkUrl(raw).url.toString(), on };
}
function authOf(v) {
  const s = String(v ?? '').trim();
  if (s.length > 2000 || /[^\x20-\x7e]/.test(s)) throw fail(400, 'That authorization value can’t be used.');
  return s || null;
}
const whereTo = h => `sends ${h.on === 'all' ? 'every message here' : 'messages that mention it, and replies in its threads,'} to ${new URL(h.url).hostname}`;

router.get('/channels/:id', wrap(async (req, res) => {
  const ch = await channelFor(req);
  res.json((await db.q(`${HOOK} WHERE h.channel_id = $1 ORDER BY h.id`, [ch.id])).rows.map(publicHook));
}));

router.post('/channels/:id', wrap(async (req, res) => {
  const ch = await channelFor(req);
  const b = req.body || {};
  const name = plain(b.name).replace(/^@+/, '').slice(0, 40).trim();
  if (name.length < 2) throw fail(400, 'Give it a name of at least two letters.');
  const out = outOptions(b);
  const auth = out.url ? authOf(b.auth) : null;
  if (/^(channel|here|everyone|planner|desk|crm|calendar|status|github)$/i.test(name)
    || (await db.q('SELECT 1 FROM users WHERE lower(name) = lower($1) AND NOT is_app', [name])).rowCount
    || (await db.q('SELECT 1 FROM channel_hooks h JOIN users u ON u.id = h.user_id WHERE h.channel_id = $1 AND lower(u.name) = lower($2)', [ch.id, name])).rowCount) {
    throw fail(409, 'That name is taken. Choose another.');
  }
  if ((await db.q('SELECT 1 FROM channel_hooks WHERE channel_id = $1', [ch.id])).rowCount >= MAX_HOOKS) throw fail(400, `A channel can have ${MAX_HOOKS} webhooks.`);
  const email = `hook-${randomUUID()}@apps.invalid`;
  const token = newToken();
  const secret = `whsec_${randomBytes(32).toString('base64url')}`;
  const user = (await db.q(
    'INSERT INTO users (email, name, color, is_app) VALUES ($1,$2,$3,true) RETURNING id, name, color, is_app', [email, name, db.colorFor(email)])).rows[0];
  const { id } = (await db.q(
    `INSERT INTO channel_hooks (channel_id, user_id, token_hash, out_url, out_on, out_secret, out_auth, created_by)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id`, [ch.id, user.id, sha(token), out.url, out.on, secret, auth, req.user.id])).rows[0];
  await hub.broadcastChannel(Number(ch.id), { type: 'app.updated', app: { ...user, channel_id: Number(ch.id) } });
  await insert(ch.id, user.id, `**${plain(req.user.name)}** added me to this channel. I can post here${out.url ? `, and Chat ${whereTo(out).replace('mention it', 'mention me').replace('its threads', 'my threads')}` : ''}.`);
  const h = (await db.q(`${HOOK} WHERE h.id = $1`, [id])).rows[0];
  res.json({ ...publicHook(h), address: address(token), secret });
}));

router.patch('/channels/:id/:hook', wrap(async (req, res) => {
  const h = await hookFor(req);
  const b = req.body || {};
  const out = outOptions({ url: b.url === undefined ? h.out_url : b.url, on: b.on === undefined ? h.out_on : b.on });
  const moved = out.url !== h.out_url;
  const auth = b.auth !== undefined ? authOf(b.auth) : moved ? null : h.out_auth;
  await db.q(
    'UPDATE channel_hooks SET out_url = $2, out_on = $3, out_auth = $4, paused = false, failures = 0, last_error = NULL WHERE id = $1',
    [h.id, out.url, out.on, out.url ? auth : null]);
  if (moved || (out.url && out.on !== h.out_on)) {
    await insert(h.channel_id, h.user_id, `**${plain(req.user.name)}** changed my settings. Chat ${out.url ? `now ${whereTo(out).replace('mention it', 'mention me').replace('its threads', 'my threads')}` : 'no longer sends messages out to me'}.`);
  }
  res.json(publicHook((await db.q(`${HOOK} WHERE h.id = $1`, [h.id])).rows[0]));
}));

router.post('/channels/:id/:hook/address', wrap(async (req, res) => {
  const h = await hookFor(req);
  const token = newToken();
  const secret = `whsec_${randomBytes(32).toString('base64url')}`;
  await db.q('UPDATE channel_hooks SET token_hash = $2, out_secret = $3 WHERE id = $1', [h.id, sha(token), secret]);
  res.json({ ...publicHook(h), address: address(token), secret });
}));

router.delete('/channels/:id/:hook', wrap(async (req, res) => {
  const h = await hookFor(req);
  await db.q('DELETE FROM channel_hooks WHERE id = $1', [h.id]);
  await insert(h.channel_id, h.user_id, `**${plain(req.user.name)}** removed me from this channel.`);
  res.json({ ok: true });
}));

router.use((err, req, res, next) => err.status ? res.status(err.status).json({ error: err.message }) : next(err));

module.exports = { tooMany, incoming, router, dispatch, mentions };
