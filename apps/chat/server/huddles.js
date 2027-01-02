const express = require('express');
const crypto = require('crypto');
const db = require('./db');
const hub = require('./ws');
const hooks = require('./hooks');
const guests = require('./guests');
const { fromSuiteServer } = require('./teams');
const { appUrl } = require('@synergy/config');

const wrap = fn => (req, res, next) => fn(req, res).catch(next);
const fail = (status, message) => Object.assign(new Error(message), { status });
const router = express.Router();
const service = express.Router();

const ROOM = /^(huddle-[0-9a-f]{32})(?:__b\d{1,2})?$/;
const EMPTY_MS = 20000;
const UNJOINED_MS = 120000;

const COLS = `h.id::int AS id, h.channel_id::int AS "channelId", h.message_id::int AS "messageId", h.started_by::int AS "startedBy",
  h.started_at AS "startedAt", h.ended_at AS "endedAt",
  COALESCE((SELECT json_agg(p.user_id) FROM huddle_people p WHERE p.huddle_id = h.id AND p.left_at IS NULL), '[]'::json) AS here,
  COALESCE((SELECT json_agg(p.user_id) FROM huddle_people p WHERE p.huddle_id = h.id), '[]'::json) AS everyone`;
const plain = h => ({ ...h, here: h.endedAt ? [] : h.here.map(Number), everyone: h.everyone.map(Number) });
const urlOf = room => `${appUrl('meet')}/room/${room}`;
const urlFor = (user, channelId, room) => urlOf(room) + (user.is_guest ? `#guest=${guests.ticket(user, 'huddle', channelId)}` : '');

const one = async id => plain((await db.q(`SELECT ${COLS} FROM huddles h WHERE h.id = $1`, [id])).rows[0]);
const liveIn = async channelId => (await db.q('SELECT id, room FROM huddles WHERE channel_id = $1 AND ended_at IS NULL', [channelId])).rows[0];
const liveFor = async userId => (await db.q(
  `SELECT ${COLS} FROM huddles h JOIN channel_members cm ON cm.channel_id = h.channel_id AND cm.user_id = $1 WHERE h.ended_at IS NULL`, [userId])).rows.map(plain);

async function tell(id) {
  const huddle = await one(id);
  await hub.broadcastChannel(huddle.channelId, { type: 'huddle', huddle });
  return huddle;
}

function lasted(from, to) {
  const minutes = Math.max(1, Math.round((new Date(to) - new Date(from)) / 60000));
  return minutes < 60 ? `${minutes} min` : `${Math.floor(minutes / 60)} hr${minutes % 60 ? ` ${minutes % 60} min` : ''}`;
}

async function close(id) {
  const h = await one(id);
  const body = h.everyone.length ? `📞 huddle ended after ${lasted(h.startedAt, h.endedAt)}` : '📞 started a huddle, but nobody joined';
  const done = h.messageId && await db.q('UPDATE messages SET body = $2 WHERE id = $1 AND deleted_at IS NULL', [h.messageId, body]);
  if (done?.rowCount) await hub.broadcastChannel(h.channelId, { type: 'message.edited', message: await require('./api').messageRow(h.messageId) });
}

async function ring(huddle, from, ids) {
  for (const id of ids) if (id !== Number(from.id)) hub.sendTo(id, { type: 'huddle.ring', huddle, from: { id: Number(from.id), name: from.name } });
}

async function member(req, channelId) {
  const id = Number(channelId);
  if (!id || !await db.isMember(id, req.user.id)) throw fail(403, 'not a member');
  return id;
}

router.post('/channels/:id/huddle', wrap(async (req, res) => {
  const channelId = await member(req, req.params.id);
  await db.openChannel(channelId);
  const now = await liveIn(channelId);
  if (now) return res.json({ url: urlFor(req.user, channelId, now.room), started: false, huddle: await one(now.id) });

  const room = `huddle-${crypto.randomBytes(16).toString('hex')}`;
  let id;
  try {
    id = (await db.q('INSERT INTO huddles (channel_id, room, started_by) VALUES ($1,$2,$3) RETURNING id', [channelId, room, req.user.id])).rows[0].id;
  } catch (e) {
    const first = e.code === '23505' && await liveIn(channelId);
    if (!first) throw e;
    return res.json({ url: urlFor(req.user, channelId, first.room), started: false, huddle: await one(first.id) });
  }
  const message = (await db.q('INSERT INTO messages (channel_id, user_id, body) VALUES ($1,$2,$3) RETURNING id',
    [channelId, req.user.id, `📞 started a huddle: [Join the huddle](${urlOf(room)})`])).rows[0];
  await db.q('UPDATE huddles SET message_id = $2 WHERE id = $1', [id, message.id]);
  await hub.broadcastChannel(channelId, { type: 'message.new', message: await require('./api').messageRow(message.id) });
  const huddle = await tell(id);
  const { kind } = (await db.q('SELECT kind FROM channels WHERE id = $1', [channelId])).rows[0];
  if (kind === 'dm') await ring(huddle, req.user, await db.memberIds(channelId));
  res.json({ url: urlFor(req.user, channelId, room), started: true, huddle });
}));

router.post('/huddles/:id/invite', wrap(async (req, res) => {
  const h = (await db.q('SELECT id, channel_id FROM huddles WHERE id = $1 AND ended_at IS NULL', [Number(req.params.id) || 0])).rows[0];
  if (!h || !await db.isMember(h.channel_id, req.user.id)) throw fail(404, 'This huddle has ended.');
  const wanted = new Set((Array.isArray(req.body?.userIds) ? req.body.userIds : []).map(Number));
  const ids = (await db.memberIds(h.channel_id)).filter(id => wanted.has(id) && id !== Number(req.user.id));
  if (!ids.length) throw fail(400, 'Choose someone in this conversation.');
  if (hooks.tooMany(`ring:${req.user.id}`)) throw fail(429, 'Too many invitations. Try again in a minute.');
  await ring(await one(h.id), req.user, ids);
  res.json({ ok: true, rang: ids.length });
}));

router.get('/huddles', wrap(async (req, res) => {
  const recent = (await db.q(
    `SELECT ${COLS} FROM huddles h JOIN channel_members cm ON cm.channel_id = h.channel_id AND cm.user_id = $1
       JOIN channels c ON c.id = h.channel_id AND c.workspace_id = $2
      WHERE h.ended_at IS NOT NULL AND EXISTS (SELECT 1 FROM huddle_people p WHERE p.huddle_id = h.id)
      ORDER BY h.ended_at DESC LIMIT 30`, [req.user.id, Number(req.query.ws) || 0])).rows.map(plain);
  res.json({ live: await liveFor(req.user.id), recent });
}));

service.use((req, res, next) => fromSuiteServer(req) ? next() : res.status(404).json({ error: 'Not found' }));

async function joinable(name) {
  const room = ROOM.exec(String(name || ''))?.[1];
  return room && (await db.q('SELECT id, channel_id FROM huddles WHERE room = $1 AND ended_at IS NULL', [room])).rows[0];
}

service.post('/access', wrap(async (req, res) => {
  const h = await joinable(req.body?.room);
  if (!h) return res.json({ ok: false, error: 'This huddle has ended. Start a new one from the conversation.' });
  const ticket = req.body.ticket;
  const guest = ticket ? await guests.access(ticket, 'huddle') : null;
  if (ticket && Number(guest?.channelId) !== Number(h.channel_id)) return res.json({ ok: false, error: 'Your guest access to this conversation has ended.' });
  const email = guest ? guest.email : String(req.body.email || '').trim().toLowerCase();
  const { rowCount } = await db.q(
    `SELECT 1 FROM channel_members cm JOIN users u ON u.id = cm.user_id WHERE cm.channel_id = $1 AND lower(u.email) = $2`, [h.channel_id, email]);
  if (!rowCount) return res.json({ ok: false, error: 'Only people in the conversation can join its huddle.' });
  const c = (await db.q('SELECT kind, name FROM channels WHERE id = $1', [h.channel_id])).rows[0];
  res.json({ ok: true, title: c.kind === 'dm' ? 'Huddle' : `Huddle in #${c.name}`, ...(guest ? { guest: { email: guest.email, name: guest.name } } : {}) });
}));

async function report(rooms) {
  const present = new Map();
  for (const r of rooms) {
    const room = ROOM.exec(String(r?.name || ''))?.[1];
    if (!room || !Array.isArray(r.people)) continue;
    const list = present.get(room) || [];
    for (const identity of r.people) list.push({ identity: String(identity), at: String(r.name) });
    present.set(room, list);
  }
  const live = (await db.q('SELECT id, room, channel_id, started_at, empty_since FROM huddles WHERE ended_at IS NULL')).rows;
  const remove = [];
  for (const room of present.keys()) {
    if (!live.some(h => h.room === room)) for (const p of present.get(room)) remove.push({ room: p.at, identity: p.identity });
  }
  for (const h of live) {
    const members = (await db.q('SELECT u.id, lower(u.email) AS email FROM channel_members cm JOIN users u ON u.id = cm.user_id WHERE cm.channel_id = $1', [h.channel_id])).rows;
    const ids = new Set();
    for (const p of present.get(h.room) || []) {
      const who = members.find(m => m.email === p.identity.toLowerCase());
      if (who) ids.add(Number(who.id)); else remove.push({ room: p.at, identity: p.identity });
    }
    const before = (await db.q('SELECT user_id, left_at FROM huddle_people WHERE huddle_id = $1', [h.id])).rows;
    const were = new Set(before.filter(p => !p.left_at).map(p => Number(p.user_id)));
    const came = [...ids].filter(id => !were.has(id));
    const left = [...were].filter(id => !ids.has(id));
    for (const id of came) {
      await db.q('INSERT INTO huddle_people (huddle_id, user_id) VALUES ($1,$2) ON CONFLICT (huddle_id, user_id) DO UPDATE SET left_at = NULL', [h.id, id]);
    }
    for (const id of left) await db.q('UPDATE huddle_people SET left_at = now() WHERE huddle_id = $1 AND user_id = $2', [h.id, id]);
    let ended = false;
    if (ids.size) {
      if (h.empty_since) await db.q('UPDATE huddles SET empty_since = NULL WHERE id = $1', [h.id]);
    } else if (!h.empty_since) {
      await db.q('UPDATE huddles SET empty_since = now() WHERE id = $1', [h.id]);
    } else {
      const wait = before.length ? EMPTY_MS : UNJOINED_MS;
      ended = (await db.q(
        `UPDATE huddles SET ended_at = empty_since WHERE id = $1 AND ended_at IS NULL AND empty_since < now() - ($2 * interval '1 millisecond') RETURNING id`, [h.id, wait])).rowCount > 0;
    }
    if (came.length || left.length || ended) await tell(h.id);
    if (ended) await close(h.id);
  }
  return remove;
}

let queue = Promise.resolve();
service.post('/present', wrap(async (req, res) => {
  if (!Array.isArray(req.body?.rooms)) throw fail(400, 'rooms must be a list');
  const mine = queue.then(() => report(req.body.rooms));
  queue = mine.catch(() => {});
  const remove = await mine;
  const { open } = (await db.q('SELECT count(*)::int AS open FROM huddles WHERE ended_at IS NULL')).rows[0];
  res.json({ remove, open });
}));

for (const r of [router, service]) r.use((err, req, res, next) => err.status ? res.status(err.status).json({ error: err.message }) : next(err));

module.exports = { router, service, liveFor };
