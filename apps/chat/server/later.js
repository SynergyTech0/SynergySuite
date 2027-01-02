const express = require('express');
const db = require('./db');
const hub = require('./ws');
const compliance = require('./compliance');

const wrap = fn => (req, res, next) => fn(req, res).catch(next);
const fail = (status, message) => Object.assign(new Error(message), { status });
const router = express.Router();
const YEAR = 366 * 86400000;
const MAX_WAITING = 200;

const changed = userId => hub.sendTo(Number(userId), { type: 'later.changed' });

function future(v) {
  const d = new Date(v);
  if (typeof v !== 'string' || isNaN(d)) throw fail(400, 'Choose a date and time.');
  if (d.getTime() <= Date.now()) throw fail(400, 'Choose a time in the future.');
  if (d.getTime() > Date.now() + YEAR) throw fail(400, 'Choose a time within the next year.');
  return d;
}
async function readable(user, id) {
  const m = (await db.q(
    `SELECT m.id, m.channel_id FROM messages m JOIN channel_members cm ON cm.channel_id = m.channel_id AND cm.user_id = $2
      WHERE m.id = $1 AND m.deleted_at IS NULL`, [Number(id) || 0, user.id])).rows[0];
  if (!m) throw fail(404, 'That message isn’t here any more.');
  return m;
}
async function room(table, where, userId) {
  const { n } = (await db.q(`SELECT count(*)::int AS n FROM ${table} WHERE user_id = $1 AND ${where}`, [userId])).rows[0];
  if (n >= MAX_WAITING) throw fail(400, `You can have ${MAX_WAITING} waiting at once.`);
}

const PLACE = `c.id::int AS "channelId", c.kind, c.name AS "channelName", c.workspace_id::int AS "workspaceId",
  (SELECT string_agg(x.name, ', ' ORDER BY x.name) FROM channel_members o JOIN users x ON x.id = o.user_id WHERE o.channel_id = c.id AND o.user_id <> $1) AS "with"`;

router.get('/later', wrap(async (req, res) => {
  const me = req.user.id;
  const saved = (await db.q(
    `SELECT m.id::int AS "messageId", m.parent_id::int AS "parentId", m.user_id::int AS "userId", u.name AS author, m.body, m.created_at AS "createdAt", s.created_at AS "savedAt", ${PLACE}
       FROM saved_messages s JOIN messages m ON m.id = s.message_id AND m.deleted_at IS NULL JOIN users u ON u.id = m.user_id
       JOIN channels c ON c.id = m.channel_id JOIN channel_members cm ON cm.channel_id = c.id AND cm.user_id = $1
      WHERE s.user_id = $1 ORDER BY s.created_at DESC LIMIT 200`, [me])).rows;
  const reminders = (await db.q(
    `SELECT r.id::int AS id, r.note, r.due_at AS "dueAt", r.sent_at IS NOT NULL AS due, r.message_id::int AS "messageId" FROM reminders r
      WHERE r.user_id = $1 ORDER BY r.due_at LIMIT 400`, [me])).rows;
  const about = reminders.some(r => r.messageId) ? (await db.q(
    `SELECT m.id::int AS "messageId", m.parent_id::int AS "parentId", u.name AS author, m.body, ${PLACE}
       FROM reminders r JOIN messages m ON m.id = r.message_id AND m.deleted_at IS NULL JOIN users u ON u.id = m.user_id
       JOIN channels c ON c.id = m.channel_id JOIN channel_members cm ON cm.channel_id = c.id AND cm.user_id = $1
      WHERE r.user_id = $1`, [me])).rows : [];
  const scheduled = (await db.q(
    `SELECT s.id::int AS id, s.body, s.parent_id::int AS "parentId", s.send_at AS "sendAt", s.state, s.problem, ${PLACE}
       FROM scheduled_messages s JOIN channels c ON c.id = s.channel_id WHERE s.user_id = $1 ORDER BY s.send_at LIMIT 400`, [me])).rows;
  res.json({ saved, reminders: reminders.map(r => ({ ...r, message: about.find(a => a.messageId === r.messageId) || null })), scheduled });
}));

router.put('/messages/:id/saved', wrap(async (req, res) => {
  const m = await readable(req.user, req.params.id);
  await db.q('INSERT INTO saved_messages (user_id, message_id) VALUES ($1,$2) ON CONFLICT DO NOTHING', [req.user.id, m.id]);
  changed(req.user.id);
  res.json({ ok: true });
}));
router.delete('/messages/:id/saved', wrap(async (req, res) => {
  await db.q('DELETE FROM saved_messages WHERE user_id = $1 AND message_id = $2', [req.user.id, Number(req.params.id) || 0]);
  changed(req.user.id);
  res.json({ ok: true });
}));

router.post('/reminders', wrap(async (req, res) => {
  const b = req.body || {};
  const at = future(b.at);
  const note = String(b.note || '').replace(/\s+/g, ' ').trim().slice(0, 300);
  const m = b.messageId ? await readable(req.user, b.messageId) : null;
  if (!m && !note) throw fail(400, 'Say what to remind you about.');
  await room('reminders', 'sent_at IS NULL', req.user.id);
  const { id } = (await db.q('INSERT INTO reminders (user_id, message_id, note, due_at) VALUES ($1,$2,$3,$4) RETURNING id',
    [req.user.id, m ? m.id : null, note, at])).rows[0];
  changed(req.user.id);
  res.json({ id: Number(id), dueAt: at });
}));
router.delete('/reminders/:id', wrap(async (req, res) => {
  await db.q('DELETE FROM reminders WHERE id = $1 AND user_id = $2', [Number(req.params.id) || 0, req.user.id]);
  changed(req.user.id);
  res.json({ ok: true });
}));

router.post('/channels/:id/scheduled', wrap(async (req, res) => {
  const b = req.body || {};
  const chId = Number(req.params.id);
  if (!chId || !await db.isMember(chId, req.user.id)) throw fail(403, 'not a member');
  await db.openChannel(chId);
  const body = String(b.body || '').slice(0, 8000).trim();
  if (!body) throw fail(400, 'empty message');
  const at = future(b.at);
  const parentId = b.parentId ? Number(b.parentId) : null;
  if (parentId && !(await db.q('SELECT 1 FROM messages WHERE id = $1 AND channel_id = $2 AND deleted_at IS NULL', [parentId, chId])).rowCount) throw fail(400, 'bad parent');
  await room('scheduled_messages', `state = 'waiting'`, req.user.id);
  const dlp = await compliance.checkMessageDlp(req.user, { channelId: chId, text: body, reply: !!parentId, override: b.dlpOverride });
  if (dlp.refuse) return res.status(dlp.refuse.status).json(dlp.refuse.body);
  const reason = typeof b.dlpOverride?.justification === 'string' ? b.dlpOverride.justification.slice(0, 500) : null;
  const { id } = (await db.q(
    `INSERT INTO scheduled_messages (channel_id, user_id, parent_id, subject, body, reason, send_at) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id`,
    [chId, req.user.id, parentId, req.identity.subject || req.identity.email, body, reason, at])).rows[0];
  changed(req.user.id);
  res.json({ id: Number(id), sendAt: at });
}));
router.delete('/scheduled/:id', wrap(async (req, res) => {
  const gone = (await db.q(`DELETE FROM scheduled_messages WHERE id = $1 AND user_id = $2 AND state <> 'sending'`, [Number(req.params.id) || 0, req.user.id])).rowCount;
  if (!gone) throw fail(409, 'That message has already been sent.');
  changed(req.user.id);
  res.json({ ok: true });
}));
router.post('/scheduled/:id/send', wrap(async (req, res) => {
  const s = (await db.q(
    `UPDATE scheduled_messages SET state = 'sending' WHERE id = $1 AND user_id = $2 AND state <> 'sending' RETURNING *`, [Number(req.params.id) || 0, req.user.id])).rows[0];
  if (!s) throw fail(409, 'That message has already been sent.');
  const problem = await deliver(s);
  if (problem) throw fail(409, problem);
  res.json({ ok: true });
}));

async function deliver(s) {
  let problem = null;
  try {
    const user = (await db.q('SELECT * FROM users WHERE id = $1', [s.user_id])).rows[0];
    const out = await require('./api').postMessage({ email: user.email, name: user.name, subject: s.subject }, user, {
      channelId: Number(s.channel_id), body: s.body, parentId: s.parent_id ? Number(s.parent_id) : null,
      override: s.reason ? { justification: s.reason } : undefined,
    });
    if (out.refuse) problem = out.refuse.body.error;
  } catch (e) {
    if (!e.status) console.error('[chat] scheduled message', e);
    problem = e.status ? e.message : 'It couldn’t be sent.';
  }
  if (problem) await db.q(`UPDATE scheduled_messages SET state = 'failed', problem = $2 WHERE id = $1`, [s.id, String(problem).slice(0, 300)]);
  else await db.q('DELETE FROM scheduled_messages WHERE id = $1', [s.id]);
  changed(s.user_id);
  return problem;
}

async function tick() {
  const due = (await db.q('UPDATE reminders SET sent_at = now() WHERE sent_at IS NULL AND due_at <= now() RETURNING id, user_id, message_id, note')).rows;
  for (const r of due) {
    const m = r.message_id && (await db.q(
      `SELECT m.id, m.parent_id, m.channel_id, m.body, u.name, c.workspace_id FROM messages m JOIN users u ON u.id = m.user_id JOIN channels c ON c.id = m.channel_id
         JOIN channel_members cm ON cm.channel_id = m.channel_id AND cm.user_id = $2 WHERE m.id = $1 AND m.deleted_at IS NULL`, [r.message_id, r.user_id])).rows[0];
    hub.sendTo(Number(r.user_id), {
      type: 'reminder.due', id: Number(r.id), note: r.note,
      message: m ? { id: Number(m.id), parentId: m.parent_id ? Number(m.parent_id) : null, channelId: Number(m.channel_id), workspaceId: Number(m.workspace_id), author: m.name, body: m.body.slice(0, 300) } : null,
    });
    changed(r.user_id);
  }
  const ready = (await db.q(`SELECT id FROM scheduled_messages WHERE state = 'waiting' AND send_at <= now() ORDER BY send_at, id LIMIT 50`)).rows;
  for (const { id } of ready) {
    const s = (await db.q(`UPDATE scheduled_messages SET state = 'sending' WHERE id = $1 AND state = 'waiting' RETURNING *`, [id])).rows[0];
    if (s) await deliver(s);
  }
}

async function start() {
  await db.q(`UPDATE scheduled_messages SET state = 'failed', problem = 'Chat restarted while sending this. Check the conversation before you send it again.' WHERE state = 'sending'`);
  const every = Number(process.env.CHAT_TIMER_MS) || 10000;
  const loop = () => tick().catch(e => console.error('[chat] reminders', e.message)).finally(() => setTimeout(loop, every).unref());
  loop();
}

router.use((err, req, res, next) => err.status ? res.status(err.status).json({ error: err.message }) : next(err));

module.exports = { router, start };
