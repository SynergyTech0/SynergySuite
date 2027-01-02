const express = require('express');
const db = require('./db');
const hub = require('./ws');

const wrap = fn => (req, res, next) => fn(req, res).catch(next);
const fail = (status, message) => Object.assign(new Error(message), { status });
const router = express.Router();

const STATUS = `CASE WHEN u.status_until IS NULL OR u.status_until > now() THEN u.status_emoji ELSE '' END AS status_emoji,
  CASE WHEN u.status_until IS NULL OR u.status_until > now() THEN u.status_text ELSE '' END AS status_text, u.status_until`;
const EVERYONE = ['channel', 'here', 'everyone', 'everybody'];
const RESERVED = [...EVERYONE, 'planner', 'desk', 'crm', 'calendar', 'status'];
const MAX_EMOJI = 128 * 1024;

const mine = async id => (await db.q(
  `SELECT u.id, COALESCE(u.guest_email, u.email) AS email, u.name, u.color, ${STATUS}, u.dnd_until, u.dnd_from, u.dnd_to FROM users u WHERE u.id = $1`, [id])).rows[0];

function when(v, what) {
  if (v == null || v === '') return null;
  const d = new Date(v);
  if (typeof v !== 'string' || isNaN(d)) throw fail(400, `Choose when ${what}.`);
  return d;
}

router.patch('/me', wrap(async (req, res) => {
  const b = req.body || {};
  const id = Number(req.user.id);
  if (b.status !== undefined) {
    const s = b.status || {};
    await db.q('UPDATE users SET status_emoji = $2, status_text = $3, status_until = $4 WHERE id = $1',
      [id, String(s.emoji || '').slice(0, 40), String(s.text || '').replace(/\s+/g, ' ').trim().slice(0, 100), when(s.until, 'the status ends')]);
  }
  if (b.dndUntil !== undefined) await db.q('UPDATE users SET dnd_until = $2 WHERE id = $1', [id, when(b.dndUntil, 'alerts start again')]);
  if (b.dndHours !== undefined) {
    const h = b.dndHours;
    const ok = h === null || (h && [h.from, h.to].every(x => Number.isInteger(x) && x >= 0 && x < 1440) && h.from !== h.to);
    if (!ok) throw fail(400, 'Choose a start and an end time that differ.');
    await db.q('UPDATE users SET dnd_from = $2, dnd_to = $3 WHERE id = $1', [id, h ? h.from : null, h ? h.to : null]);
  }
  const me = await mine(id);
  hub.sendTo(id, { type: 'me.changed', me });
  if (b.status !== undefined) {
    await hub.broadcastAbout(id, { type: 'user.status', userId: id, status_emoji: me.status_emoji, status_text: me.status_text, status_until: me.status_until });
  }
  res.json(me);
}));

async function groupsIn(wsId) {
  const { rows } = await db.q('SELECT id, handle, name, created_by FROM mention_groups WHERE workspace_id = $1 ORDER BY handle', [wsId]);
  const members = (await db.q(
    'SELECT m.group_id, m.user_id FROM mention_group_members m JOIN mention_groups g ON g.id = m.group_id WHERE g.workspace_id = $1', [wsId])).rows;
  return rows.map(g => ({
    id: Number(g.id), handle: g.handle, name: g.name, createdBy: g.created_by == null ? null : Number(g.created_by),
    memberIds: members.filter(m => Number(m.group_id) === Number(g.id)).map(m => Number(m.user_id)),
  }));
}

const inWorkspace = async (req, id) => {
  const wsId = Number(id);
  if (!wsId || !await db.isWorkspaceMember(wsId, req.user.id)) throw fail(403, 'not a workspace member');
  return wsId;
};
const tell = async (wsId, event) => { for (const uid of await db.workspaceMemberIds(wsId)) hub.sendTo(uid, event); };

async function groupFields(b, wsId) {
  const handle = String(b.handle || '').trim().toLowerCase().replace(/^@+/, '');
  if (!/^[a-z0-9][a-z0-9-]{1,29}$/.test(handle)) throw fail(400, 'Use 2 to 30 letters, numbers and dashes for the team’s @name.');
  if (RESERVED.includes(handle) || (await db.q('SELECT 1 FROM users WHERE lower(name) = $1', [handle])).rowCount) throw fail(409, 'That name is taken. Choose another.');
  const ids = [...new Set((Array.isArray(b.memberIds) ? b.memberIds : []).map(Number).filter(Number.isSafeInteger))];
  const allowed = new Set(await db.workspaceMemberIds(wsId));
  const members = ids.filter(id => allowed.has(id));
  if (!members.length) throw fail(400, 'Choose at least one person.');
  return { handle, name: String(b.name || '').replace(/\s+/g, ' ').trim().slice(0, 80) || handle, members };
}
async function fill(groupId, members) {
  await db.q('DELETE FROM mention_group_members WHERE group_id = $1', [groupId]);
  for (const id of members) await db.q('INSERT INTO mention_group_members (group_id, user_id) VALUES ($1,$2) ON CONFLICT DO NOTHING', [groupId, id]);
}
async function groupFor(req) {
  const g = (await db.q('SELECT * FROM mention_groups WHERE id = $1', [Number(req.params.id) || 0])).rows[0];
  if (!g || !await db.isWorkspaceMember(g.workspace_id, req.user.id)) throw fail(404, 'That team isn’t here any more.');
  const member = (await db.q('SELECT 1 FROM mention_group_members WHERE group_id = $1 AND user_id = $2', [g.id, req.user.id])).rowCount;
  if (!member && Number(g.created_by) !== Number(req.user.id)) throw fail(403, 'Only someone in this team can change it.');
  return g;
}
const taken = e => { throw e.code === '23505' ? fail(409, 'That name is taken. Choose another.') : e; };

router.post('/groups', wrap(async (req, res) => {
  const wsId = await inWorkspace(req, (req.body || {}).workspaceId);
  const f = await groupFields(req.body, wsId);
  const { id } = (await db.q('INSERT INTO mention_groups (workspace_id, handle, name, created_by) VALUES ($1,$2,$3,$4) RETURNING id',
    [wsId, f.handle, f.name, req.user.id]).catch(taken)).rows[0];
  await fill(id, f.members);
  const groups = await groupsIn(wsId);
  await tell(wsId, { type: 'groups.changed', workspaceId: wsId });
  res.json(groups.find(g => g.id === Number(id)));
}));
router.put('/groups/:id', wrap(async (req, res) => {
  const g = await groupFor(req);
  const f = await groupFields(req.body || {}, Number(g.workspace_id));
  await db.q('UPDATE mention_groups SET handle = $2, name = $3 WHERE id = $1', [g.id, f.handle, f.name]).catch(taken);
  await fill(g.id, f.members);
  await tell(g.workspace_id, { type: 'groups.changed', workspaceId: Number(g.workspace_id) });
  res.json((await groupsIn(g.workspace_id)).find(x => x.id === Number(g.id)));
}));
router.delete('/groups/:id', wrap(async (req, res) => {
  const g = await groupFor(req);
  await db.q('DELETE FROM mention_groups WHERE id = $1', [g.id]);
  await tell(g.workspace_id, { type: 'groups.changed', workspaceId: Number(g.workspace_id) });
  res.json({ ok: true });
}));

function imageType(b) {
  if (b.length > 8 && b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png';
  if (b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg';
  if (/^GIF8[79]a/.test(b.subarray(0, 6).toString('latin1'))) return 'image/gif';
  if (b.subarray(0, 4).toString('latin1') === 'RIFF' && b.subarray(8, 12).toString('latin1') === 'WEBP') return 'image/webp';
  return null;
}
const emojiIn = async wsId => (await db.q(
  'SELECT id::int AS id, name, created_by::int AS "createdBy" FROM custom_emoji WHERE workspace_id = $1 ORDER BY name', [wsId])).rows;

router.post('/emoji', express.raw({ type: 'application/octet-stream', limit: MAX_EMOJI }), wrap(async (req, res) => {
  const wsId = await inWorkspace(req, req.query.ws);
  const name = String(req.query.name || '').trim().toLowerCase().replace(/^:+|:+$/g, '');
  if (!/^[a-z0-9_-]{2,30}$/.test(name)) throw fail(400, 'Use 2 to 30 letters, numbers, dashes and underscores for the name.');
  const type = Buffer.isBuffer(req.body) && imageType(req.body);
  if (!type) throw fail(400, 'Choose a PNG, JPEG, GIF or WebP picture.');
  await db.q('INSERT INTO custom_emoji (workspace_id, name, type, data, created_by) VALUES ($1,$2,$3,$4,$5)',
    [wsId, name, type, req.body.toString('base64'), req.user.id]).catch(taken);
  await tell(wsId, { type: 'emoji.changed', workspaceId: wsId });
  res.json(await emojiIn(wsId));
}));
router.get('/emoji/:id', wrap(async (req, res) => {
  const e = (await db.q('SELECT workspace_id, type, data FROM custom_emoji WHERE id = $1', [Number(req.params.id) || 0])).rows[0];
  const here = e && (req.user.is_guest
    ? (await db.q('SELECT 1 FROM guest_channels g JOIN channels c ON c.id = g.channel_id WHERE g.user_id = $1 AND c.workspace_id = $2', [req.user.id, e.workspace_id])).rowCount
    : await db.isWorkspaceMember(e.workspace_id, req.user.id));
  if (!here) throw fail(404, 'not found');
  res.set({ 'content-type': e.type, 'cache-control': 'private, max-age=31536000, immutable', 'x-content-type-options': 'nosniff', 'content-security-policy': "default-src 'none'" });
  res.end(Buffer.from(e.data, 'base64'));
}));
router.delete('/emoji/:id', wrap(async (req, res) => {
  const e = (await db.q('DELETE FROM custom_emoji WHERE id = $1 AND created_by = $2 RETURNING workspace_id', [Number(req.params.id) || 0, req.user.id])).rows[0];
  if (!e) throw fail(403, 'Only the person who added an emoji can remove it.');
  await tell(e.workspace_id, { type: 'emoji.changed', workspaceId: Number(e.workspace_id) });
  res.json({ ok: true });
}));

router.use((err, req, res, next) => {
  if (err.type === 'entity.too.large') return res.status(413).json({ error: 'Emoji pictures can be up to 128 KB.' });
  return err.status ? res.status(err.status).json({ error: err.message }) : next(err);
});

module.exports = { router, mine, groupsIn, emojiIn, STATUS, EVERYONE, RESERVED };
