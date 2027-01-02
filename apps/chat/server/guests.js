const express = require('express');
const crypto = require('node:crypto');
const db = require('./db');
const hub = require('./ws');
const files = require('./files');
const canvas = require('./canvas');
const people = require('./people');
const { signGuestToken, verifyGuestToken } = require('@synergy/identity');
const { appUrl } = require('@synergy/config');

const wrap = fn => (req, res, next) => fn(req, res).catch(next);
const fail = (status, message) => Object.assign(new Error(message), { status });

const COOKIE = 'chat_guest';
const DAY = 86400000;
const LINK_MS = 7 * DAY;
const SESSION_MS = 90 * DAY;
const TICKET_S = 12 * 3600;
const MAX_GUESTS = 100;
const EMAIL = /^[^\s@<>(),;:"[\]\\]{1,64}@[a-z0-9-]+(\.[a-z0-9-]+)+$/i;
const UNSEEN = /[\u0000-\u001f\u007f\u200b-\u200f\u202a-\u202e\u2066-\u2069\ufeff]/g;

const hashOf = token => crypto.createHash('sha256').update(String(token)).digest('hex');
const spareSecret = crypto.randomBytes(32).toString('hex');
const ticketSecret = () => `chat-guest-ticket:${process.env.PROXY_SHARED_SECRET || spareSecret}`;

async function makeKey(userId, kind, ms) {
  const token = crypto.randomBytes(32).toString('base64url');
  await db.q(`INSERT INTO guest_keys (hash, user_id, kind, expires_at) VALUES ($1,$2,$3, now() + ($4 * interval '1 millisecond'))`,
    [hashOf(token), userId, kind, ms]);
  return token;
}

async function newLink(userId) {
  await db.q(`DELETE FROM guest_keys WHERE user_id = $1 AND kind = 'link'`, [userId]);
  const token = await makeKey(userId, 'link', LINK_MS);
  return { link: `${appUrl('chat')}/guest#join=${token}`, linkEndsAt: new Date(Date.now() + LINK_MS) };
}

async function letIn(userId, channelId) {
  const { rowCount } = await db.q('INSERT INTO channel_members (channel_id, user_id) VALUES ($1,$2) ON CONFLICT DO NOTHING', [channelId, userId]);
  if (!rowCount) return;
  const ch = (await db.q('SELECT * FROM channels WHERE id = $1', [channelId])).rows[0];
  hub.sendTo(Number(userId), { type: 'channel.invited', channel: ch });
  hub.broadcastChannel(Number(channelId), { type: 'member.joined', channelId: Number(channelId), userId: Number(userId) });
  files.changed(channelId);
  canvas.changed(channelId);
}

async function takeOut(userId, channelId) {
  await db.q('DELETE FROM channel_members WHERE channel_id = $1 AND user_id = $2', [channelId, userId]);
  hub.sendTo(Number(userId), { type: 'channel.removed', channelId: Number(channelId) });
  hub.broadcastChannel(Number(channelId), { type: 'channel.changed', channelId: Number(channelId) });
  files.changed(channelId);
  canvas.changed(channelId);
}

async function settle(userId) {
  const left = (await db.q('SELECT count(*)::int AS n FROM guest_channels WHERE user_id = $1', [userId])).rows[0].n;
  if (!left) {
    await db.q('DELETE FROM guest_keys WHERE user_id = $1', [userId]);
    await db.q('UPDATE users SET guest_joined_at = NULL WHERE id = $1', [userId]);
  }
  const near = new Set(left ? await db.companions(userId) : []);
  const dms = (await db.q(
    `SELECT cm.channel_id, (SELECT json_agg(x.user_id) FROM channel_members x WHERE x.channel_id = cm.channel_id AND x.user_id <> $1) AS others
       FROM channel_members cm JOIN channels c ON c.id = cm.channel_id AND c.kind = 'dm' WHERE cm.user_id = $1`, [userId])).rows;
  for (const d of dms) if ((d.others || []).some(id => !near.has(Number(id))) || !left) await takeOut(userId, d.channel_id);
  if (!left) hub.close(Number(userId));
}

async function remove(userId, channelId) {
  const { rowCount } = await db.q('DELETE FROM guest_channels WHERE user_id = $1 AND channel_id = $2', [userId, channelId]);
  if (!rowCount) return false;
  await takeOut(userId, channelId);
  await settle(userId);
  return true;
}

async function endDue(userId = null) {
  const due = (await db.q(
    'SELECT user_id, channel_id FROM guest_channels WHERE expires_at <= now() AND ($1::bigint IS NULL OR user_id = $1)', [userId])).rows;
  for (const g of due) await remove(g.user_id, g.channel_id);
}

async function sweep() {
  await endDue();
  await db.q('DELETE FROM guest_keys WHERE expires_at <= now()');
  const loose = (await db.q(
    `SELECT u.id FROM users u WHERE u.is_guest AND u.guest_joined_at IS NOT NULL
        AND NOT EXISTS (SELECT 1 FROM guest_channels g WHERE g.user_id = u.id)`)).rows;
  for (const u of loose) await settle(u.id);
}
function start(everyMs = Number(process.env.CHAT_GUEST_SWEEP_MS) || 30000) {
  setInterval(() => sweep().catch(e => console.error('[chat] guests', e.message)), everyMs).unref();
}

const router = express.Router();

const GUEST = `u.id::int AS id, u.name, u.guest_email AS email, u.color, g.expires_at AS "endsAt", u.guest_joined_at AS "joinedAt", u.last_seen_at AS "seenAt"`;
const guestsIn = async channelId => (await db.q(
  `SELECT ${GUEST} FROM guest_channels g JOIN users u ON u.id = g.user_id WHERE g.channel_id = $1 ORDER BY lower(u.name), u.id`, [channelId])).rows;

async function channelOf(req) {
  const ch = (await db.q(
    `SELECT c.*, w.source AS team FROM channels c JOIN workspaces w ON w.id = c.workspace_id WHERE c.id = $1 AND c.kind <> 'dm'`, [Number(req.params.id) || 0])).rows[0];
  const owns = ch && Number(ch.created_by) === Number(req.user.id);
  if (!ch || (!owns && !await db.isMember(ch.id, req.user.id))) throw fail(404, 'not found');
  return { ch, owns };
}
function whyNot(ch, owns) {
  if (!owns) return 'Only the person who created this channel can invite guests.';
  if (ch.source_key || ch.team) return 'This channel belongs to a team in Groups, so guests can’t be added here.';
  if (ch.name === 'general') return 'Everyone starts in #general, so guests can’t be added here.';
  if (ch.archived_at) return 'This channel is archived.';
  return null;
}
async function mineToManage(req) {
  const { ch, owns } = await channelOf(req);
  if (!owns) throw fail(403, 'Only the person who created this channel can manage its guests.');
  const g = (await db.q(`SELECT ${GUEST} FROM guest_channels g JOIN users u ON u.id = g.user_id WHERE g.channel_id = $1 AND g.user_id = $2`,
    [ch.id, Number(req.params.guest) || 0])).rows[0];
  if (!g) throw fail(404, 'That guest isn’t in this channel any more.');
  return { ch, g };
}
function endDate(v) {
  if (v == null || v === '') return null;
  const d = new Date(v);
  if (typeof v !== 'string' || isNaN(d) || d <= new Date()) throw fail(400, 'Choose an end date that is still to come.');
  return d;
}

router.get('/channels/:id/guests', wrap(async (req, res) => {
  const { ch, owns } = await channelOf(req);
  res.json({ canManage: owns, refused: whyNot(ch, owns), guests: await guestsIn(ch.id) });
}));

router.post('/channels/:id/guests', wrap(async (req, res) => {
  const { ch, owns } = await channelOf(req);
  const no = whyNot(ch, owns);
  if (no) throw fail(owns ? 400 : 403, no);
  if (!await db.isMember(ch.id, req.user.id)) throw fail(403, 'not a member');
  const b = req.body || {};
  const email = String(b.email || '').trim().toLowerCase();
  const name = String(b.name || '').replace(UNSEEN, '').replace(/[@[\]()*_`<>]/g, '').replace(/\s+/g, ' ').trim().slice(0, 60);
  if (!name) throw fail(400, 'Type the guest’s name.');
  if (email.length > 200 || !EMAIL.test(email)) throw fail(400, 'Type the guest’s email address.');
  const endsAt = endDate(b.endsAt);
  if ((await db.q('SELECT 1 FROM users WHERE lower(email) = $1 AND NOT is_guest', [email])).rowCount) {
    throw fail(409, 'That person already has an account here. Use Add people instead.');
  }
  let guest = (await db.q('SELECT * FROM users WHERE is_guest AND guest_by = $1 AND guest_email = $2', [req.user.id, email])).rows[0];
  const same = (await db.q(
    `SELECT 1 FROM users u WHERE lower(u.name) = lower($1) AND u.id <> $3 AND (u.is_app OR EXISTS (SELECT 1 FROM guest_channels x WHERE x.user_id = u.id AND x.channel_id = $4)
        OR EXISTS (SELECT 1 FROM workspace_members wm WHERE wm.user_id = u.id AND wm.workspace_id = $2))`, [name, ch.workspace_id, guest?.id || 0, ch.id])).rowCount;
  if (same || people.RESERVED.includes(name.toLowerCase())) throw fail(409, 'Someone here already uses that name. Add a last name or a company.');
  if ((await guestsIn(ch.id)).length >= MAX_GUESTS) throw fail(400, `A channel can have ${MAX_GUESTS} guests.`);
  if (!guest) {
    const address = `guest-${crypto.randomBytes(8).toString('hex')}@guests.invalid`;
    guest = (await db.q(
      `INSERT INTO users (email, name, color, is_guest, guest_email, guest_by) VALUES ($1,$2,$3,true,$4,$5)
       ON CONFLICT DO NOTHING RETURNING *`, [address, name, db.colorFor(email), email, req.user.id])).rows[0]
      || (await db.q('SELECT * FROM users WHERE is_guest AND guest_by = $1 AND guest_email = $2', [req.user.id, email])).rows[0];
  } else if (guest.name !== name) {
    guest = (await db.q('UPDATE users SET name = $2 WHERE id = $1 RETURNING *', [guest.id, name])).rows[0];
  }
  await db.q('INSERT INTO guest_channels (user_id, channel_id, expires_at) VALUES ($1,$2,$3) ON CONFLICT (user_id, channel_id) DO UPDATE SET expires_at = $3',
    [guest.id, ch.id, endsAt]);
  const signedIn = guest.guest_joined_at
    && (await db.q(`SELECT 1 FROM guest_keys WHERE user_id = $1 AND kind = 'session' AND expires_at > now()`, [guest.id])).rowCount > 0;
  if (guest.guest_joined_at) await letIn(guest.id, ch.id);
  const link = signedIn ? { link: null } : await newLink(guest.id);
  res.json({ guest: (await guestsIn(ch.id)).find(g => g.id === Number(guest.id)), ...link });
}));

router.post('/channels/:id/guests/:guest/link', wrap(async (req, res) => {
  const { g } = await mineToManage(req);
  res.json({ guest: g, ...await newLink(g.id) });
}));

router.patch('/channels/:id/guests/:guest', wrap(async (req, res) => {
  const { ch, g } = await mineToManage(req);
  const endsAt = endDate((req.body || {}).endsAt);
  await db.q('UPDATE guest_channels SET expires_at = $3 WHERE user_id = $1 AND channel_id = $2', [g.id, ch.id, endsAt]);
  res.json({ ...g, endsAt });
}));

router.delete('/channels/:id/guests/:guest', wrap(async (req, res) => {
  const { ch, g } = await mineToManage(req);
  await remove(g.id, ch.id);
  res.json({ ok: true });
}));

const guestsSeenBy = async userId => (await db.q(
  `SELECT u.id, u.guest_email AS email, u.name, u.color, true AS is_guest, ${people.STATUS},
      EXISTS (SELECT 1 FROM channel_members a JOIN channel_members b ON b.channel_id = a.channel_id AND b.user_id = $1
        JOIN channels c ON c.id = a.channel_id AND c.kind <> 'dm' WHERE a.user_id = u.id) AS near
     FROM users u WHERE u.is_guest AND (
      EXISTS (SELECT 1 FROM channel_members a JOIN channel_members b ON b.channel_id = a.channel_id AND b.user_id = $1 WHERE a.user_id = u.id)
      OR EXISTS (SELECT 1 FROM messages m JOIN channel_members cm ON cm.channel_id = m.channel_id AND cm.user_id = $1 WHERE m.user_id = u.id))
    ORDER BY u.name`, [userId])).rows;

const guestRouter = express.Router();

function readCookie(req) {
  for (const part of String(req.headers.cookie || '').split(';')) {
    const at = part.indexOf('=');
    if (at > 0 && part.slice(0, at).trim() === COOKIE) return part.slice(at + 1).trim();
  }
  return null;
}
const setCookie = (req, res, token, ms) => res.cookie(COOKIE, token, { path: '/guest', httpOnly: true, secure: req.secure, sameSite: 'lax', maxAge: ms });

function sameSite(req) {
  const origin = req.headers.origin;
  if (!origin) return true;
  try { return new URL(origin).host === req.headers.host; } catch { return false; }
}

async function sessionOf(req) {
  const token = readCookie(req);
  if (!token) return null;
  const find = async () => (await db.q(
    `SELECT u.*, k.hash AS key_hash, k.expires_at AS key_ends FROM guest_keys k JOIN users u ON u.id = k.user_id AND u.is_guest
      WHERE k.hash = $1 AND k.kind = 'session' AND k.expires_at > now()
        AND EXISTS (SELECT 1 FROM guest_channels g WHERE g.user_id = u.id AND (g.expires_at IS NULL OR g.expires_at > now()))`, [hashOf(token)])).rows[0];
  const user = await find();
  if (!user) return null;
  await endDue(user.id);
  if (new Date(user.key_ends) - Date.now() < SESSION_MS - DAY) {
    await db.q(`UPDATE guest_keys SET expires_at = now() + ($2 * interval '1 millisecond') WHERE hash = $1`, [user.key_hash, SESSION_MS]);
    await db.q('UPDATE users SET last_seen_at = now() WHERE id = $1', [user.id]);
    user.renew = token;
  }
  return user;
}

async function invitation(token) {
  const u = typeof token === 'string' && token.length < 200 && (await db.q(
    `SELECT u.id, u.name, u.guest_email AS email, b.name AS by FROM guest_keys k JOIN users u ON u.id = k.user_id AND u.is_guest LEFT JOIN users b ON b.id = u.guest_by
      WHERE k.hash = $1 AND k.kind = 'link' AND k.expires_at > now()`, [hashOf(token)])).rows[0];
  const channels = u ? (await db.q(
    `SELECT c.id, c.name, w.name AS workspace FROM guest_channels g JOIN channels c ON c.id = g.channel_id JOIN workspaces w ON w.id = c.workspace_id
      WHERE g.user_id = $1 AND (g.expires_at IS NULL OR g.expires_at > now()) ORDER BY lower(c.name)`, [u.id])).rows : [];
  if (!channels.length) throw fail(410, 'This link has been used or has ended. Ask the person who invited you for a new one.');
  return { u, channels };
}

guestRouter.use((req, res, next) => {
  if (!['GET', 'HEAD'].includes(req.method) && !sameSite(req)) return res.status(403).json({ error: 'Cross-site request refused' });
  next();
});

guestRouter.post('/invitation', wrap(async (req, res) => {
  const { u, channels } = await invitation(req.body?.token);
  const now = await sessionOf(req);
  res.json({ name: u.name, email: u.email, by: u.by, workspace: channels[0].workspace, channels: channels.map(c => c.name),
    replaces: now && Number(now.id) !== Number(u.id) ? now.name : null });
}));

guestRouter.post('/join', wrap(async (req, res) => {
  const { u, channels } = await invitation(req.body?.token);
  const { rowCount } = await db.q(`DELETE FROM guest_keys WHERE hash = $1 AND kind = 'link'`, [hashOf(req.body.token)]);
  if (!rowCount) throw fail(410, 'This link has been used or has ended. Ask the person who invited you for a new one.');
  await db.q('UPDATE users SET guest_joined_at = COALESCE(guest_joined_at, now()), last_seen_at = now() WHERE id = $1', [u.id]);
  for (const c of channels) await letIn(u.id, c.id);
  setCookie(req, res, await makeKey(u.id, 'session', SESSION_MS), SESSION_MS);
  res.json({ ok: true });
}));

guestRouter.use((req, res, next) => wrap(async () => {
  const user = await sessionOf(req);
  if (!user) return res.status(401).json({ error: 'Your guest access has ended. Ask the person who invited you for a new link.' });
  if (user.renew) setCookie(req, res, user.renew, SESSION_MS);
  req.user = user;
  req.identity = { email: user.email, name: user.name, subject: user.email };
  next();
})(req, res, next));

guestRouter.post('/signout', wrap(async (req, res) => {
  await db.q('DELETE FROM guest_keys WHERE hash = $1', [req.user.key_hash]);
  res.clearCookie(COOKIE, { path: '/guest' });
  hub.close(Number(req.user.id));
  res.json({ ok: true });
}));

guestRouter.get('/me', wrap(async (req, res) => {
  const me = await people.mine(req.user.id);
  const workspaces = (await db.q(
    `SELECT DISTINCT w.id, w.name, w.slug FROM guest_channels g JOIN channels c ON c.id = g.channel_id JOIN workspaces w ON w.id = c.workspace_id
      WHERE g.user_id = $1 ORDER BY w.id`, [me.id])).rows;
  if (!workspaces.length) throw fail(401, 'Your guest access has ended. Ask the person who invited you for a new link.');
  const asked = Number(req.query.ws) || 0;
  const wsId = Number((workspaces.find(w => Number(w.id) === asked) || workspaces[0]).id);
  const near = await db.companions(me.id);
  const known = (await db.q(
    `SELECT u.id, u.name, u.color, u.is_guest, ${people.STATUS}, u.id = ANY($2::bigint[]) AS near FROM users u WHERE NOT u.is_app AND (u.id = $1 OR u.id = ANY($2::bigint[])
        OR EXISTS (SELECT 1 FROM channel_members a JOIN channel_members b ON b.channel_id = a.channel_id AND b.user_id = $1 WHERE a.user_id = u.id)
        OR EXISTS (SELECT 1 FROM messages m JOIN channel_members cm ON cm.channel_id = m.channel_id AND cm.user_id = $1 WHERE m.user_id = u.id)) ORDER BY u.name`,
    [me.id, near])).rows;
  const apps = (await db.q(
    `SELECT u.id, u.name, u.color, u.is_app, h.channel_id::int AS channel_id FROM users u LEFT JOIN channel_hooks h ON h.user_id = u.id
      WHERE u.is_app AND EXISTS (SELECT 1 FROM messages m JOIN channel_members cm ON cm.channel_id = m.channel_id AND cm.user_id = $1 WHERE m.user_id = u.id)`, [me.id])).rows;
  const mentionNames = [me.name, ...people.EVERYONE];
  const channels = await require('./api').channelsFor(me.id, wsId, mentionNames);
  const nearby = new Set([Number(me.id), ...near]);
  res.json({
    guest: true, me, workspaces, activeWorkspace: wsId, users: known.filter(u => nearby.has(Number(u.id))), directory: known, guests: known.filter(u => u.is_guest), apps,
    plannerUrl: null, driveUrl: appUrl('drive'),
    channels: channels.filter(c => !c.archived_at), archived: channels.filter(c => c.archived_at), browsable: [], elsewhere: [], groups: [],
    emoji: await people.emojiIn(wsId),
    saved: (await db.q('SELECT message_id::int AS id FROM saved_messages WHERE user_id = $1 ORDER BY created_at DESC LIMIT 1000', [me.id])).rows.map(r => r.id),
    mentionNames, online: hub.onlineIds().filter(id => nearby.has(id)),
  });
}));

guestRouter.post('/channels/:id/leave', wrap(async (req, res) => {
  if (!await remove(req.user.id, Number(req.params.id) || 0)) throw fail(404, 'not found');
  res.json({ ok: true });
}));

const OPEN = [
  ['PATCH', '/me'],
  ['GET POST', '/channels/\\d+/messages'],
  ['PATCH', '/channels/\\d+/mine'],
  ['POST', '/channels/\\d+/(read|unread|huddle|whiteboard|scheduled|files)'],
  ['GET', '/channels/\\d+/(files|pins|canvas/content)'],
  ['GET', '/channels/\\d+/files/[0-9a-f-]{36}'],
  ['PATCH DELETE', '/messages/\\d+'],
  ['POST', '/messages/\\d+/reactions'],
  ['PUT DELETE', '/messages/\\d+/(saved|pin)'],
  ['GET', '/later'],
  ['POST', '/reminders'],
  ['DELETE', '/(reminders|scheduled)/\\d+'],
  ['POST', '/scheduled/\\d+/send'],
  ['GET', '/huddles'],
  ['POST', '/huddles/\\d+/invite'],
  ['GET', '/search'],
  ['POST', '/dms'],
  ['GET', '/emoji/\\d+'],
].map(([methods, path]) => ({ methods: methods.split(' '), path: new RegExp(`^${path}$`) }));
const mayUse = (method, path) => OPEN.some(o => o.methods.includes(method === 'HEAD' ? 'GET' : method) && o.path.test(path));

guestRouter.use((req, res, next) => mayUse(req.method, req.path) ? next() : res.status(403).json({ error: 'Guests can’t do that.' }));

const ticket = (user, use, channelId) =>
  signGuestToken({ use, user: Number(user.id), channel: Number(channelId) }, ticketSecret(), TICKET_S);

async function access(token, use) {
  const t = verifyGuestToken(String(token || ''), ticketSecret());
  if (!t || t.use !== use) return null;
  const u = (await db.q(
    `SELECT u.email, u.name FROM guest_channels g JOIN users u ON u.id = g.user_id AND u.is_guest WHERE u.id = $1 AND (g.expires_at IS NULL OR g.expires_at > now())`, [t.user])).rows[0];
  if (!u || !await db.isMember(t.channel, t.user)) return null;
  return { channelId: t.channel, email: u.email, name: u.name };
}

const service = express.Router();
service.use((req, res, next) => require('./teams').fromSuiteServer(req) ? next() : res.status(404).json({ error: 'Not found' }));
service.post('/access', wrap(async (req, res) => {
  const a = await access(req.body?.ticket, 'whiteboard');
  res.json(a ? { ok: true, source: `chat:${a.channelId}`, guest: { email: a.email, name: a.name } } : { ok: false });
}));

const refusals = (err, req, res, next) => err.status ? res.status(err.status).json({ error: err.message }) : next(err);
for (const r of [router, guestRouter, service]) r.use(refusals);

module.exports = { router, guestRouter, service, start, sweep, sessionOf, sameSite, guestsSeenBy, ticket, access, mayUse };
