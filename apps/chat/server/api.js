const express = require('express');
const db = require('./db');
const hub = require('./ws');
const compliance = require('./compliance');
const suiteSearch = require('./search');
const whiteboard = require('./whiteboard');
const planner = require('./planner');
const plannerBot = require('./planner-bot');
const suiteApps = require('./apps');
const hooks = require('./hooks');
const files = require('./files');
const canvas = require('./canvas');
const templates = require('./templates');
const people = require('./people');
const guests = require('./guests');
const { SearchInputError } = require('@synergy/search');
const { appUrl } = require('@synergy/config');

const router = express.Router();
const wrap = fn => (req, res, next) => fn(req, res).catch(next);
const fail = (status, message) => Object.assign(new Error(message), { status });
const NOTIFY = ['all', 'mentions', 'off'];

const MSG_COLS = `m.id, m.channel_id, m.user_id, m.parent_id, m.body,
  m.created_at, m.edited_at, m.deleted_at,
  (SELECT json_build_object('boardId', pc.board_id, 'cardId', pc.card_id, 'key', pc.card_key, 'created', pc.created,
      'reply', EXISTS (SELECT 1 FROM planner_replies pr WHERE pr.message_id = m.id))
     FROM planner_cards pc WHERE pc.message_id = m.id) AS planner,
  (SELECT json_build_object('app', ai.app, 'key', ai.app || ':' || ai.kind || ':' || ai.item_id)
     FROM app_items ai WHERE ai.message_id = m.id) AS app_item,
  (SELECT json_build_object('id', hd.id, 'startedAt', hd.started_at, 'endedAt', hd.ended_at,
      'everyone', (SELECT json_agg(hp.user_id) FROM huddle_people hp WHERE hp.huddle_id = hd.id))
     FROM huddles hd WHERE hd.message_id = m.id) AS huddle,
  EXISTS (SELECT 1 FROM pins pn WHERE pn.message_id = m.id) AS pinned`;

async function messageRow(id) {
  const { rows } = await db.q(
    `SELECT ${MSG_COLS},
       COALESCE((SELECT count(*) FROM messages r WHERE r.parent_id = m.id AND r.deleted_at IS NULL), 0)::int AS reply_count,
       COALESCE((SELECT json_agg(json_build_object('emoji', x.emoji, 'user_id', x.user_id))
                 FROM reactions x WHERE x.message_id = m.id), '[]'::json) AS reactions
     FROM messages m WHERE m.id = $1`, [id]);
  return rows[0];
}

async function channelsFor(userId, wsId, mentionNames) {
  const channels = (await db.q(
    `SELECT c.id, c.kind, c.name, c.topic, c.dm_key, c.created_by, c.source_key IS NOT NULL AS from_team, c.archived_at, c.canvas_edit, cm.last_read_msg, cm.notify, cm.starred,
       (SELECT count(*) FROM channel_members x WHERE x.channel_id = c.id)::int AS member_count,
       COALESCE((SELECT count(*) FROM messages m
          WHERE m.channel_id = c.id AND m.id > cm.last_read_msg
            AND m.deleted_at IS NULL AND m.user_id <> $1), 0)::int AS unread,
       (SELECT json_agg(x.user_id) FROM channel_members x WHERE x.channel_id = c.id) AS member_ids
     FROM channels c JOIN channel_members cm ON cm.channel_id = c.id AND cm.user_id = $1
     WHERE c.workspace_id = $2
     ORDER BY c.kind = 'dm', lower(c.name)`, [userId, wsId])).rows;
  const likes = mentionNames.map((_, i) => `m.body ILIKE $${i + 3}`).join(' OR ');
  const named = channels.some(c => c.unread) ? (await db.q(
    `SELECT m.channel_id, m.body FROM messages m JOIN channel_members cm ON cm.channel_id = m.channel_id AND cm.user_id = $1
       JOIN channels c ON c.id = m.channel_id AND c.workspace_id = $2
      WHERE m.id > cm.last_read_msg AND m.deleted_at IS NULL AND m.user_id <> $1 AND (${likes}) ORDER BY m.id DESC LIMIT 500`,
    [userId, wsId, ...mentionNames.map(n => `%@${n.replace(/[\\%_]/g, '\\$&')}%`)])).rows : [];
  const calledIn = new Set(named.filter(m => mentionNames.some(n => hooks.mentions(m.body, n))).map(m => Number(m.channel_id)));
  for (const c of channels) c.has_mention = calledIn.has(Number(c.id));
  return channels;
}

// ---- bootstrap ---- (scoped to a workspace; ?ws=<id>, defaults to the first)
router.get('/me', wrap(async (req, res) => {
  const me = await people.mine(req.user.id);
  const workspaces = await db.userWorkspaces(me.id);
  const online = hub.onlineIds();
  const directory = (await db.q('SELECT id, email, name, color FROM users WHERE NOT is_app AND NOT is_guest ORDER BY name')).rows;
  const outside = await guests.guestsSeenBy(me.id);
  const apps = (await db.q(
    `SELECT u.id, u.name, u.color, u.is_app, h.channel_id::int AS channel_id FROM users u LEFT JOIN channel_hooks h ON h.user_id = u.id
      WHERE u.is_app AND (u.email = 'planner@apps.invalid'
        OR EXISTS (SELECT 1 FROM channel_members cm WHERE cm.channel_id = h.channel_id AND cm.user_id = $1)
        OR EXISTS (SELECT 1 FROM messages m JOIN channel_members cm ON cm.channel_id = m.channel_id AND cm.user_id = $1 WHERE m.user_id = u.id))`,
    [me.id])).rows;
  const plannerUrl = appUrl('planner');
  if (!workspaces.length) {
    return res.json({ me, workspaces: [], activeWorkspace: null, users: directory, directory, guests: outside, apps, plannerUrl, driveUrl: appUrl('drive'), channels: [], browsable: [], archived: [], elsewhere: [], groups: [], emoji: [], saved: [], mentionNames: [me.name, ...people.EVERYONE], online });
  }
  let wsId = Number(req.query.ws) || 0;
  if (!workspaces.some(w => Number(w.id) === wsId)) wsId = Number(workspaces[0].id);

  // Members of the active workspace — used for DMs and mention autocomplete.
  const users = (await db.q(
    `SELECT u.id, u.email, u.name, u.color, ${people.STATUS} FROM users u
       JOIN workspace_members wm ON wm.user_id = u.id AND wm.workspace_id = $1
     ORDER BY u.name`, [wsId])).rows;

  const groups = await people.groupsIn(wsId);
  const mentionNames = [me.name, ...people.EVERYONE, ...groups.filter(g => g.memberIds.includes(Number(me.id))).map(g => g.handle)];

  const channels = await channelsFor(me.id, wsId, mentionNames);
  const saved = (await db.q('SELECT message_id::int AS id FROM saved_messages WHERE user_id = $1 ORDER BY created_at DESC LIMIT 1000', [me.id])).rows.map(r => r.id);

  const elsewhere = workspaces.length > 1 ? (await db.q(
    `SELECT c.id, c.kind, c.name, c.workspace_id, cm.notify FROM channels c JOIN channel_members cm ON cm.channel_id = c.id AND cm.user_id = $1
      WHERE c.workspace_id <> $2 AND c.archived_at IS NULL`, [me.id, wsId])).rows : [];

  const browsable = (await db.q(
    `SELECT c.id, c.name, c.topic,
       (SELECT count(*) FROM channel_members x WHERE x.channel_id = c.id)::int AS member_count
     FROM channels c
     WHERE c.kind = 'public' AND c.archived_at IS NULL AND c.workspace_id = $2 AND NOT EXISTS
       (SELECT 1 FROM channel_members cm WHERE cm.channel_id = c.id AND cm.user_id = $1)
     ORDER BY lower(c.name)`, [me.id, wsId])).rows;

  res.json({ me, workspaces, activeWorkspace: wsId, users, directory, guests: outside, apps, plannerUrl, driveUrl: appUrl('drive'),
    channels: channels.filter(c => !c.archived_at), archived: channels.filter(c => c.archived_at), browsable, elsewhere, groups, emoji: await people.emojiIn(wsId), saved, mentionNames, online });
}));

// ---- workspaces ----
router.post('/workspaces', wrap(async (req, res) => {
  const name = String((req.body || {}).name || '').trim();
  if (name.length < 2) return res.status(400).json({ error: 'Workspace name is too short' });
  const ws = await db.createWorkspace(name.slice(0, 60), req.user.id);
  res.json(ws);
}));

// ---- channels ----
router.post('/channels', wrap(async (req, res) => {
  const { name, topic = '', kind = 'public', workspaceId } = req.body || {};
  const wsId = Number(workspaceId);
  if (!wsId || !await db.isWorkspaceMember(wsId, req.user.id)) return res.status(403).json({ error: 'not a workspace member' });
  const clean = String(name || '').trim().toLowerCase().replace(/[^a-z0-9-_]+/g, '-').replace(/^-+|-+$/g, '');
  if (!clean) return res.status(400).json({ error: 'invalid channel name' });
  if (!['public', 'private'].includes(kind)) return res.status(400).json({ error: 'invalid kind' });
  const { template, parts, memberIds } = req.body;
  const from = template ? await templates.find(wsId, template, req.user) : null;
  const inWs = new Set(await db.workspaceMemberIds(wsId));
  const joining = [...new Set((Array.isArray(memberIds) ? memberIds : []).map(Number))].filter(id => inWs.has(id) && id !== Number(req.user.id)).slice(0, 200);
  let ch;
  try {
    ch = (await db.q(
      `INSERT INTO channels (kind, name, topic, created_by, workspace_id) VALUES ($1,$2,$3,$4,$5) RETURNING *`,
      [kind, clean, String(topic).slice(0, 250), req.user.id, wsId])).rows[0];
  } catch (e) {
    if (e.code === '23505') return res.status(409).json({ error: 'channel exists' });
    throw e;
  }
  await db.q('INSERT INTO channel_members (channel_id, user_id) VALUES ($1,$2)', [ch.id, req.user.id]);
  // Notify only this workspace's members (other workspaces don't care).
  if (kind === 'public') {
    const event = { type: 'channel.created', channel: { ...ch, member_count: 1 } };
    for (const uid of inWs) hub.sendTo(uid, event);
  }
  for (const id of joining) {
    await db.q('INSERT INTO channel_members (channel_id, user_id) VALUES ($1,$2) ON CONFLICT DO NOTHING', [ch.id, id]);
    hub.sendTo(id, { type: 'channel.invited', channel: ch });
  }
  res.json(from ? { ...ch, setup: await templates.apply(req, ch, from, parts) } : ch);
}));

router.post('/channels/:id/join', wrap(async (req, res) => {
  const chId = Number(req.params.id);
  const ch = (await db.q(`SELECT * FROM channels WHERE id = $1`, [chId])).rows[0];
  if (!ch || ch.kind !== 'public' || !await db.isWorkspaceMember(ch.workspace_id, req.user.id)) return res.status(404).json({ error: 'not found' });
  await db.q(
    `INSERT INTO channel_members (channel_id, user_id) VALUES ($1,$2) ON CONFLICT DO NOTHING`,
    [chId, req.user.id]);
  hub.broadcastChannel(chId, { type: 'member.joined', channelId: chId, userId: Number(req.user.id) });
  files.changed(chId);
  canvas.changed(chId);
  res.json({ ok: true });
}));

router.post('/channels/:id/invite', wrap(async (req, res) => {
  const chId = Number(req.params.id);
  const userId = Number((req.body || {}).userId);
  if (!await db.isMember(chId, req.user.id)) return res.status(403).json({ error: 'not a member' });
  const ch = (await db.q(`SELECT * FROM channels WHERE id = $1 AND kind <> 'dm'`, [chId])).rows[0];
  if (!ch) return res.status(404).json({ error: 'not found' });
  if (!(await db.q('SELECT 1 FROM users WHERE id = $1 AND NOT is_app AND NOT is_guest', [userId])).rows[0]) return res.status(404).json({ error: 'no such person' });
  // Inviting into a channel also brings the person into that channel's workspace.
  if (ch.workspace_id) {
    await db.q('INSERT INTO workspace_members (workspace_id, user_id) VALUES ($1,$2) ON CONFLICT DO NOTHING', [ch.workspace_id, userId]);
  }
  await db.q(
    `INSERT INTO channel_members (channel_id, user_id) VALUES ($1,$2) ON CONFLICT DO NOTHING`,
    [chId, userId]);
  hub.sendTo(userId, { type: 'channel.invited', channel: ch });
  hub.broadcastChannel(chId, { type: 'member.joined', channelId: chId, userId });
  files.changed(chId);
  canvas.changed(chId);
  res.json({ ok: true });
}));

router.post('/channels/:id/leave', wrap(async (req, res) => {
  const chId = Number(req.params.id);
  await db.q('DELETE FROM channel_members WHERE channel_id = $1 AND user_id = $2', [chId, req.user.id]);
  await Promise.all([files.changed(chId), canvas.changed(chId)]);
  res.json({ ok: true });
}));

// Files shared in a channel: the attachment messages ("📎 [name](url)") that are still there.
const FILE_RE = /^📎 \[([^\]]*)\]\((\S+?)\)/u;
router.get('/channels/:id/files', wrap(async (req, res) => {
  const chId = Number(req.params.id);
  if (!await db.isMember(chId, req.user.id)) return res.status(403).json({ error: 'not a member' });
  const { rows } = await db.q(
    `SELECT id, user_id, body, created_at FROM messages
      WHERE channel_id = $1 AND deleted_at IS NULL AND body LIKE $2
      ORDER BY id DESC LIMIT 500`, [chId, '📎 [%']);
  res.json(rows.map(r => {
    const m = FILE_RE.exec(r.body);
    return m && { messageId: r.id, userId: r.user_id, name: m[1], url: m[2], createdAt: r.created_at };
  }).filter(Boolean));
}));

// Delete a channel for everyone. Only the person who created it may, and not while anyone
// who wrote in it is on legal hold (their messages have to stay).
router.delete('/channels/:id', wrap(async (req, res) => {
  const chId = Number(req.params.id);
  const ch = (await db.q(`SELECT * FROM channels WHERE id = $1 AND kind <> 'dm'`, [chId])).rows[0];
  if (!ch) return res.status(404).json({ error: 'not found' });
  if (Number(ch.created_by) !== Number(req.user.id)) {
    return res.status(403).json({ error: 'Only the person who created this channel can delete it.' });
  }
  const authors = (await db.q(
    `SELECT DISTINCT COALESCE(u.guest_email, u.email) AS email FROM messages m JOIN users u ON u.id = m.user_id WHERE m.channel_id = $1`, [chId])).rows;
  for (const a of authors) {
    if (await compliance.policy.onHold(a.email)) {
      return res.status(409).json({ error: 'Someone in this channel is under a legal hold, so it has to stay.' });
    }
  }
  await files.drop(chId);
  await canvas.drop(chId);
  const members = await db.memberIds(chId);
  await db.q('DELETE FROM channels WHERE id = $1', [chId]);
  for (const uid of members) hub.sendTo(Number(uid), { type: 'channel.removed', channelId: chId });
  await guests.sweep();
  res.json({ ok: true });
}));

async function ownChannel(req) {
  const ch = (await db.q(`SELECT * FROM channels WHERE id = $1 AND kind <> 'dm'`, [Number(req.params.id) || 0])).rows[0];
  if (!ch || !await db.isMember(ch.id, req.user.id)) throw fail(404, 'not found');
  if (Number(ch.created_by) !== Number(req.user.id)) throw fail(403, 'Only the person who created this channel can archive it.');
  if (ch.source_key) throw fail(400, 'This channel belongs to a team in Groups.');
  if (ch.name === 'general') throw fail(400, 'Everyone starts in #general, so it can’t be archived.');
  return ch;
}
const setArchived = on => wrap(async (req, res) => {
  const ch = await ownChannel(req);
  await db.q(`UPDATE channels SET archived_at = ${on ? 'COALESCE(archived_at, now())' : 'NULL'} WHERE id = $1`, [ch.id]);
  canvas.changed(ch.id);
  hub.broadcastChannel(Number(ch.id), { type: 'channel.changed', channelId: Number(ch.id) });
  res.json({ ok: true });
});
router.post('/channels/:id/archive', setArchived(true));
router.post('/channels/:id/unarchive', setArchived(false));

router.patch('/channels/:id/mine', wrap(async (req, res) => {
  const b = req.body || {};
  if (b.notify !== undefined && !NOTIFY.includes(b.notify)) throw fail(400, 'Choose all messages, mentions or nothing.');
  const row = (await db.q(
    `UPDATE channel_members SET notify = COALESCE($3, notify), starred = COALESCE($4, starred) WHERE channel_id = $1 AND user_id = $2 RETURNING notify, starred`,
    [Number(req.params.id) || 0, req.user.id, b.notify ?? null, b.starred === undefined ? null : !!b.starred])).rows[0];
  if (!row) throw fail(403, 'not a member');
  hub.sendTo(Number(req.user.id), { type: 'channel.mine', channelId: Number(req.params.id), ...row });
  res.json(row);
}));

// ---- DMs ----
router.post('/dms', wrap(async (req, res) => {
  const b = req.body || {};
  const wsId = Number(b.workspaceId);
  const me = Number(req.user.id);
  const others = [...new Set((Array.isArray(b.userIds) ? b.userIds : [b.userId]).map(Number))].filter((id, _, all) => id !== me || all.length === 1);
  if (!others.length || others.some(id => !Number.isSafeInteger(id) || id <= 0)) return res.status(400).json({ error: 'userId required' });
  if (others.length > 8) return res.status(400).json({ error: 'A group message can have up to 9 people. Make a channel for more.' });
  const everyone = [...new Set([me, ...others])];
  const visiting = (await db.q('SELECT id FROM users WHERE id = ANY($1::bigint[]) AND is_guest', [everyone])).rows.map(r => Number(r.id));
  for (const id of visiting) {
    const near = wsId ? await db.companions(id, wsId) : [];
    if (everyone.some(x => x !== id && !near.includes(x))) return res.status(400).json({ error: 'You can only message a guest who is in a channel with everyone here.' });
  }
  if (!wsId || (!visiting.includes(me) && !await db.isWorkspaceMember(wsId, me))) return res.status(403).json({ error: 'not a workspace member' });
  for (const id of others) if (!visiting.includes(id) && !await db.isWorkspaceMember(wsId, id)) return res.status(400).json({ error: 'that person is not in this workspace' });
  const key = (others.length === 1 ? [me, others[0]] : [me, ...others]).sort((x, y) => x - y).join(':');
  let ch = (await db.q('SELECT * FROM channels WHERE workspace_id = $1 AND dm_key = $2 AND kind = \'dm\'', [wsId, key])).rows[0];
  if (!ch) {
    try {
      ch = (await db.q(
        `INSERT INTO channels (kind, dm_key, created_by, workspace_id) VALUES ('dm', $1, $2, $3) RETURNING *`,
        [key, me, wsId])).rows[0];
    } catch (e) {
      if (e.code !== '23505') throw e;
      ch = (await db.q('SELECT * FROM channels WHERE workspace_id = $1 AND dm_key = $2 AND kind = \'dm\'', [wsId, key])).rows[0];
    }
    for (const uid of new Set([me, ...others])) {
      await db.q(
        'INSERT INTO channel_members (channel_id, user_id) VALUES ($1,$2) ON CONFLICT DO NOTHING',
        [ch.id, uid]);
    }
    const withMembers = { ...ch, member_ids: [me, ...others], member_count: others.length + 1 };
    for (const id of others) hub.sendTo(id, { type: 'channel.invited', channel: withMembers });
  } else if (visiting.length) {
    for (const id of visiting) await db.q('INSERT INTO channel_members (channel_id, user_id) VALUES ($1,$2) ON CONFLICT DO NOTHING', [ch.id, id]);
  }
  res.json(ch);
}));

// ---- messages ----
router.get('/channels/:id/messages', wrap(async (req, res) => {
  const chId = Number(req.params.id);
  if (!await db.isMember(chId, req.user.id)) return res.status(403).json({ error: 'not a member' });
  const limit = Math.min(Number(req.query.limit) || 50, 200);
  const parent = req.query.parent ? Number(req.query.parent) : null;
  const before = req.query.before ? Number(req.query.before) : null;
  const params = [chId];
  let where = `m.channel_id = $1 AND ` + (parent ? `m.parent_id = $${params.push(parent)}` : 'm.parent_id IS NULL');
  if (before) where += ` AND m.id < $${params.push(before)}`;
  const { rows } = await db.q(
    `SELECT ${MSG_COLS},
       COALESCE((SELECT count(*) FROM messages r WHERE r.parent_id = m.id AND r.deleted_at IS NULL), 0)::int AS reply_count,
       COALESCE((SELECT json_agg(json_build_object('emoji', x.emoji, 'user_id', x.user_id))
                 FROM reactions x WHERE x.message_id = m.id), '[]'::json) AS reactions
     FROM messages m WHERE ${where}
     ORDER BY m.id ${parent ? 'ASC' : 'DESC'} LIMIT $${params.push(limit)}`, params);
  res.json(parent ? rows : rows.reverse());
}));

async function postMessage(identity, user, { channelId: chId, body, parentId, override }) {
  if (!await db.isMember(chId, user.id)) throw fail(403, 'not a member');
  await db.openChannel(chId);
  if (parentId) {
    const p = (await db.q('SELECT channel_id FROM messages WHERE id = $1', [parentId])).rows[0];
    if (!p || Number(p.channel_id) !== chId) throw fail(400, 'bad parent');
  }
  const dlp = await compliance.checkMessageDlp(user, { channelId: chId, text: body, reply: !!parentId, override });
  if (dlp.refuse) return { refuse: dlp.refuse };
  const { rows } = await db.q(
    `INSERT INTO messages (channel_id, user_id, parent_id, body) VALUES ($1,$2,$3,$4) RETURNING id`,
    [chId, user.id, parentId, body]);
  const msg = await messageRow(rows[0].id);
  dlp.report(msg.id);
  // sender has read their own message
  await db.q(
    `UPDATE channel_members SET last_read_msg = GREATEST(last_read_msg, $3)
     WHERE channel_id = $1 AND user_id = $2`, [chId, user.id, msg.id]);
  hub.broadcastChannel(chId, { type: 'message.new', message: msg });
  if (user.is_guest) return { message: msg };
  hooks.dispatch(msg.id);
  const asked = await plannerBot.take(identity, user, msg) || await suiteApps.take(identity, user, msg);
  const notice = asked ? null : await planner.syncReply(identity, parentId, msg.id, body);
  return { message: notice ? { ...msg, notice } : msg };
}

router.post('/channels/:id/messages', wrap(async (req, res) => {
  const b = req.body || {};
  const body = String(b.body || '').slice(0, 8000).trim();
  if (!body) return res.status(400).json({ error: 'empty message' });
  const out = await postMessage(req.identity, req.user, {
    channelId: Number(req.params.id), body, parentId: b.parentId ? Number(b.parentId) : null, override: b.dlpOverride,
  });
  if (out.refuse) return res.status(out.refuse.status).json(out.refuse.body);
  res.json(out.message);
}));

router.get('/channels/:id/pins', wrap(async (req, res) => {
  const chId = Number(req.params.id);
  if (!await db.isMember(chId, req.user.id)) throw fail(403, 'not a member');
  res.json((await db.q(
    `SELECT ${MSG_COLS}, p.user_id AS pinned_by, p.created_at AS pinned_at FROM pins p JOIN messages m ON m.id = p.message_id AND m.deleted_at IS NULL
      WHERE p.channel_id = $1 ORDER BY p.created_at DESC`, [chId])).rows);
}));
const setPinned = on => wrap(async (req, res) => {
  const id = Number(req.params.id) || 0;
  const m = (await db.q('SELECT channel_id FROM messages WHERE id = $1 AND deleted_at IS NULL', [id])).rows[0];
  if (!m || !await db.isMember(Number(m.channel_id), req.user.id)) throw fail(404, 'not found');
  await db.openChannel(m.channel_id);
  if (on) {
    if ((await db.q('SELECT count(*)::int AS n FROM pins WHERE channel_id = $1', [m.channel_id])).rows[0].n >= 100) throw fail(400, 'A conversation can have 100 pins.');
    await db.q('INSERT INTO pins (message_id, channel_id, user_id) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING', [id, m.channel_id, req.user.id]);
  } else await db.q('DELETE FROM pins WHERE message_id = $1', [id]);
  const msg = await messageRow(id);
  hub.broadcastChannel(Number(m.channel_id), { type: 'message.edited', message: msg });
  res.json(msg);
});
router.put('/messages/:id/pin', setPinned(true));
router.delete('/messages/:id/pin', setPinned(false));

// ---- whiteboard: the channel's board in the Whiteboard app, which every member can draw on ----
const boardWrap = fn => wrap((req, res) => fn(req, res).catch(e => {
  if (!e.status) throw e;
  res.status(e.status).json({ error: e.message });
}));

async function boardChannel(req) {
  const id = Number(req.params.id);
  if (!await db.isMember(id, req.user.id)) throw fail(403, 'not a member');
  return id;
}

router.post('/channels/:id/whiteboard', boardWrap(async (req, res) => {
  const chId = await boardChannel(req);
  const board = await whiteboard.openBoard(chId, req.user);
  const url = req.user.is_guest ? `${new URL(board.url).origin}/guest/${board.id}#${guests.ticket(req.user, 'whiteboard', chId)}` : board.url;
  res.json({ url, created: board.created });
}));

router.get('/channels/:id/whiteboard/drawing', boardWrap(async (req, res) => {
  const board = await whiteboard.openBoard(await boardChannel(req), req.user);
  res.json({ ...await whiteboard.drawing(board, req.user), url: board.url });
}));

router.post('/channels/:id/whiteboard/drawing', boardWrap(async (req, res) => {
  const chId = await boardChannel(req);
  const { dlpOverride, ...input } = req.body || {};
  await db.openChannel(chId);
  const dlp = await whiteboard.checkDrawing(req.user, chId, input, dlpOverride);
  if (dlp.refuse) return res.status(dlp.refuse.status).json(dlp.refuse.body);
  const board = await whiteboard.openBoard(chId, req.user);
  const out = await whiteboard.drawing(board, req.user, input);
  dlp.report();
  res.json({ ...out, url: board.url });
}));

router.post('/channels/:id/whiteboard/check', boardWrap(async (req, res) => {
  const chId = await boardChannel(req);
  const { dlpOverride, ...input } = req.body || {};
  await db.openChannel(chId);
  const dlp = await whiteboard.checkDrawing(req.user, chId, input, dlpOverride);
  if (dlp.refuse) return res.status(dlp.refuse.status).json(dlp.refuse.body);
  dlp.report();
  res.json({ ok: true });
}));

router.patch('/messages/:id', wrap(async (req, res) => {
  const id = Number(req.params.id);
  const body = String((req.body || {}).body || '').slice(0, 8000).trim();
  if (!body) return res.status(400).json({ error: 'empty message' });
  const own = (await db.q(
    'SELECT channel_id, parent_id FROM messages WHERE id = $1 AND user_id = $2 AND deleted_at IS NULL',
    [id, req.user.id])).rows[0];
  if (!own) return res.status(404).json({ error: 'not found' });
  await db.openChannel(own.channel_id);
  const dlp = await compliance.checkMessageDlp(req.user, {
    channelId: Number(own.channel_id), text: body, reply: !!own.parent_id, edit: true, override: (req.body || {}).dlpOverride,
  });
  if (dlp.refuse) return res.status(dlp.refuse.status).json(dlp.refuse.body);
  const rows = await compliance.editMessage(req.user, id, body);
  if (!rows.length) return res.status(404).json({ error: 'not found' });
  const msg = await messageRow(id);
  dlp.report(id);
  hub.broadcastChannel(Number(rows[0].channel_id), { type: 'message.edited', message: msg });
  const notice = req.user.is_guest ? null : await planner.syncChange(req.identity, id, body);
  res.json(notice ? { ...msg, notice } : msg);
}));

router.delete('/messages/:id', wrap(async (req, res) => {
  const id = Number(req.params.id);
  const rows = await compliance.deleteMessages(req.user, [id]);
  if (!rows.length) return res.status(404).json({ error: 'not found' });
  hub.broadcastChannel(Number(rows[0].channel_id), {
    type: 'message.deleted', messageId: id,
    channelId: Number(rows[0].channel_id),
    parentId: rows[0].parent_id ? Number(rows[0].parent_id) : null,
  });
  const notice = req.user.is_guest ? null : await planner.syncChange(req.identity, id, null);
  res.json(notice ? { ok: true, notice } : { ok: true });
}));

router.post('/messages/:id/reactions', wrap(async (req, res) => {
  const id = Number(req.params.id);
  const emoji = String((req.body || {}).emoji || '').slice(0, 40);
  if (!emoji) return res.status(400).json({ error: 'emoji required' });
  const m = (await db.q('SELECT channel_id FROM messages WHERE id = $1 AND deleted_at IS NULL', [id])).rows[0];
  if (!m || !await db.isMember(Number(m.channel_id), req.user.id)) {
    return res.status(404).json({ error: 'not found' });
  }
  await db.openChannel(m.channel_id);
  const del = await db.q(
    'DELETE FROM reactions WHERE message_id = $1 AND user_id = $2 AND emoji = $3', [id, req.user.id, emoji]);
  if (del.rowCount === 0) {
    await db.q('INSERT INTO reactions (message_id, user_id, emoji) VALUES ($1,$2,$3)', [id, req.user.id, emoji]);
  }
  const msg = await messageRow(id);
  hub.broadcastChannel(Number(m.channel_id), { type: 'message.edited', message: msg });
  res.json(msg);
}));

// ---- read cursor ----
router.post('/channels/:id/read', wrap(async (req, res) => {
  const chId = Number(req.params.id);
  const lastId = Number((req.body || {}).lastMessageId) || 0;
  const was = (await db.q('SELECT last_read_msg FROM channel_members WHERE channel_id = $1 AND user_id = $2', [chId, req.user.id])).rows[0];
  await db.q(
    `UPDATE channel_members SET last_read_msg = GREATEST(last_read_msg, $3)
     WHERE channel_id = $1 AND user_id = $2`, [chId, req.user.id, lastId]);
  hub.sendTo(Number(req.user.id), { type: 'channel.read', channelId: chId, unread: 0 });
  res.json({ ok: true, was: Number(was?.last_read_msg) || 0 });
}));

router.post('/channels/:id/unread', wrap(async (req, res) => {
  const chId = Number(req.params.id);
  const from = Number((req.body || {}).messageId) || 0;
  const m = (await db.q('SELECT 1 FROM messages WHERE id = $1 AND channel_id = $2 AND deleted_at IS NULL', [from, chId])).rows[0];
  if (!m || !await db.isMember(chId, req.user.id)) throw fail(404, 'not found');
  await db.q('UPDATE channel_members SET last_read_msg = $3 WHERE channel_id = $1 AND user_id = $2', [chId, req.user.id, from - 1]);
  const { n } = (await db.q('SELECT count(*)::int AS n FROM messages WHERE channel_id = $1 AND id >= $2 AND deleted_at IS NULL AND user_id <> $3', [chId, from, req.user.id])).rows[0];
  const unread = Math.max(1, n);
  hub.sendTo(Number(req.user.id), { type: 'channel.read', channelId: chId, unread });
  res.json({ unread });
}));

// ---- search ----
router.get('/search', wrap(async (req, res) => {
  const { text, filters } = suiteSearch.readFilters(req.query.q);
  if (text.length < 2 && !filters.length) return res.json([]);
  const wsId = Number(req.query.ws) || 0;
  const params = [req.user.id];
  const p = v => `$${params.push(v)}`;
  const like = v => p(`%${v.replace(/[\\%_]/g, '\\$&')}%`);
  const where = [];
  if (text) where.push(`m.body ILIKE ${like(text)}`);
  if (wsId) where.push(`c.workspace_id = ${p(wsId)}`);
  for (const f of filters) {
    if (f.key === 'from') where.push(f.value === 'me' ? 'm.user_id = $1' : `u.name ILIKE ${like(f.value)}`);
    else if (f.key === 'in') where.push(`lower(c.name) = ${p(f.value)}`);
    else if (f.key === 'before') where.push(`m.created_at < ${p(f.from)}`);
    else if (f.key === 'after') where.push(`m.created_at >= ${p(f.to)}`);
    else if (f.key === 'on') where.push(`m.created_at >= ${p(f.from)} AND m.created_at < ${p(f.to)}`);
    else if (f.value === 'file') where.push(`m.body LIKE ${p('📎 [%')}`);
    else if (f.value === 'pin') where.push('EXISTS (SELECT 1 FROM pins pn WHERE pn.message_id = m.id)');
    else where.push(`m.body LIKE ${p('%http%://%')}`);
  }
  const { rows } = await db.q(
    `SELECT m.id, m.channel_id, m.parent_id, m.body, m.created_at, m.user_id, c.name AS channel_name, c.kind
     FROM messages m
     JOIN users u ON u.id = m.user_id
     JOIN channels c ON c.id = m.channel_id
     JOIN channel_members cm ON cm.channel_id = m.channel_id AND cm.user_id = $1
     WHERE m.deleted_at IS NULL AND ${where.join(' AND ')}
     ORDER BY m.id DESC LIMIT 30`, params);
  res.json(rows);
}));

// ---- suite search (the Search app, on the signed-in person's behalf) ----
router.post('/search', wrap(async (req, res) => {
  try {
    res.json(await suiteSearch.search(req.user, req.body));
  } catch (e) {
    if (e instanceof SearchInputError) return res.status(400).json({ error: e.message });
    throw e;
  }
}));

router.use((err, req, res, next) => err.status ? res.status(err.status).json({ error: err.message }) : next(err));

module.exports = router;
module.exports.postMessage = postMessage;
module.exports.channelsFor = channelsFor;
module.exports.messageRow = messageRow; // shared with the team service routes (teams.js)
