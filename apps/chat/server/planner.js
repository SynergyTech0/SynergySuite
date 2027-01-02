const express = require('express');
const db = require('./db');
const hub = require('./ws');
const compliance = require('./compliance');
const { appUrl } = require('@synergy/config');

const router = express.Router();
const wrap = fn => (req, res, next) => fn(req, res).catch(next);
const messageRow = id => require('./api').messageRow(id);

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const EVENTS = ['created', 'moved', 'done', 'comments', 'assigned', 'due', 'sprints'];
const DEFAULT_EVENTS = ['created', 'moved', 'done', 'comments'];
const OVERLAP_MS = 120000;
const PAGE = 100;
const MAX_PAGES = 5;
const DIGEST_OVER = 10;

const fail = (status, message) => Object.assign(new Error(message), { status });

function plannerUrl(env = process.env) {
  const u = env.PLANNER_INTERNAL_URL || (env.NODE_ENV === 'production' ? 'http://planner:3600' : 'http://localhost:3600');
  return u.replace(/\/+$/, '');
}

const boardUrl = boardId => `${appUrl('planner')}/b/${boardId}`;
const cardUrl = (boardId, cardId) => `${boardUrl(boardId)}?card=${cardId}`;

async function planner(who, method, path, body) {
  const headers = {
    'x-auth-request-email': who.email,
    'x-auth-request-preferred-username': who.name,
    'x-auth-request-user': who.subject || who.email,
  };
  if (process.env.PROXY_SHARED_SECRET) headers['x-proxy-auth-secret'] = process.env.PROXY_SHARED_SECRET;
  if (body) headers['content-type'] = 'application/json';
  let res;
  try {
    res = await fetch(`${plannerUrl()}${path}`, {
      method, headers, body: body && JSON.stringify(body), redirect: 'manual', signal: AbortSignal.timeout(8000),
    });
  } catch {
    throw fail(502, 'Planner didn’t answer. Try again in a moment.');
  }
  if (res.status === 404) throw fail(404, 'That isn’t in Planner any more, or you aren’t on its board.');
  if (res.status === 403) throw fail(403, 'You can view this Planner board but not change it.');
  const data = await res.json().catch(() => null);
  if (!res.ok || data === null) throw fail(502, `Planner answered ${res.status}.`);
  return data;
}

const locks = new Map();
function onBoard(boardId, fn) {
  const run = (locks.get(boardId) || Promise.resolve()).then(fn);
  const settled = run.catch(() => {});
  locks.set(boardId, settled);
  settled.then(() => { if (locks.get(boardId) === settled) locks.delete(boardId); });
  return run;
}

// ---- wording ----
const plain = (s, n = 200) => {
  const t = String(s ?? '').replace(/@\[([^\]\n]{1,100})\]\([0-9a-f-]{36}\)/gi, '@$1').replace(/\s+/g, ' ').trim();
  return (t.length > n ? `${t.slice(0, n)}…` : t).replace(/\[/g, '(').replace(/\]/g, ')').replace(/[*`~]/g, '');
};
const link = (label, url) => `[${label}](${url})`;
const day = v => new Date(v).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' });

function eventOf(a) {
  switch (a.type) {
    case 'card_created': return 'created';
    case 'card_moved': return 'moved';
    case 'comment_added': return 'comments';
    case 'member_added': return 'assigned';
    case 'due_changed': return 'due';
    case 'sprint_started':
    case 'sprint_completed': return 'sprints';
    case 'card_updated': return a.data?.field === 'isComplete' ? 'done' : null;
    default: return null;
  }
}

function cardLink(boardId, a) {
  const key = a.issueKey ? plain(a.issueKey) : '';
  const title = plain(a.cardTitle, 120);
  const label = [key, title].filter(Boolean).join(' ') || 'a card';
  return a.cardId ? link(label, cardUrl(boardId, a.cardId)) : label;
}

function describe(boardId, a) {
  const who = `**${plain(a.actor) || 'Planner'}**`;
  const d = a.data || {};
  const it = cardLink(boardId, a);
  switch (a.type) {
    case 'card_created': return `${who} created ${it}`;
    case 'card_moved': {
      const from = plain(d.toBoard ? d.fromBoard : d.from) || '?';
      const to = plain(d.toBoard || d.to) || '?';
      return `${who} moved ${it} from ${from} to **${to}**${a.completed ? ' and completed it' : ''}`;
    }
    case 'comment_added': return `${who} commented on ${it}\n> ${plain(d.excerpt)}`;
    case 'member_added': return `${who} assigned ${plain(d.name) || 'someone'} to ${it}`;
    case 'due_changed': return d.to ? `${who} set the due date of ${it} to ${day(d.to)}` : `${who} removed the due date from ${it}`;
    case 'sprint_started': return `${who} started sprint **${plain(d.name)}**`;
    case 'sprint_completed': return `${who} completed sprint **${plain(d.name)}**`;
    default: return d.to ? `${who} completed ${it}` : `${who} reopened ${it}`;
  }
}

function coalesce(items) {
  const completes = a => a.type === 'card_updated' && a.data?.field === 'isComplete' && !!a.data.to;
  const together = (a, b) => a.cardId === b.cardId && a.createdAt === b.createdAt;
  const moves = items.filter(a => a.type === 'card_moved');
  return items
    .filter(a => !(completes(a) && moves.some(m => together(m, a))))
    .map(a => a.type === 'card_moved' && items.some(x => completes(x) && together(x, a)) ? { ...a, completed: true } : a);
}

// ---- posting as Planner ----
let appUser;
function appUserId() {
  appUser ||= db.q(
    `INSERT INTO users (email, name, color, is_app) VALUES ('planner@apps.invalid', 'Planner', '#0f766e', true)
     ON CONFLICT (email) DO UPDATE SET is_app = true RETURNING id`)
    .then(r => r.rows[0].id, e => { appUser = null; throw e; });
  return appUser;
}

async function insertPost(q, channelId, body, { parentId = null, card } = {}) {
  const { rows } = await q(
    'INSERT INTO messages (channel_id, user_id, parent_id, body) VALUES ($1,$2,$3,$4) RETURNING id',
    [channelId, await appUserId(), parentId, body.slice(0, 8000)]);
  const id = Number(rows[0].id);
  if (card) {
    await q('INSERT INTO planner_cards (message_id, board_id, card_id, card_key, created) VALUES ($1,$2,$3,$4,$5)',
      [id, card.boardId, card.cardId, card.key || null, !!card.created]);
  }
  return id;
}

async function savePost(channelId, body, opts, more) {
  await appUserId();
  const client = await db.pool.connect();
  const q = (s, p) => client.query(s, p);
  try {
    await q('BEGIN');
    const id = await insertPost(q, channelId, body, opts);
    await more?.(q, id);
    await q('COMMIT');
    return id;
  } catch (e) {
    await q('ROLLBACK').catch(() => {});
    throw e;
  } finally {
    client.release();
  }
}

async function announce(channelId, id) {
  const message = await messageRow(id);
  if (!message) return;
  hub.broadcastChannel(Number(channelId), { type: 'message.new', message });
  require('./hooks').dispatch(id);
}

async function post(channelId, body, opts) {
  const id = await savePost(channelId, body, opts);
  await announce(channelId, id);
  return id;
}

// ---- updates from connected boards ----
async function freshActivity(who, l) {
  const floor = new Date(l.since).getTime() - OVERLAP_MS;
  const known = new Set(l.seen);
  const found = new Map();
  let before = '';
  for (let page = 0; page < MAX_PAGES; page++) {
    const rows = await planner(who, 'GET', `/api/boards/${encodeURIComponent(l.board_id)}/activity?limit=${PAGE}${before}`);
    for (const a of rows) if (new Date(a.createdAt).getTime() > floor) found.set(a.id, a);
    const last = rows[rows.length - 1];
    if (rows.length < PAGE || new Date(last.createdAt).getTime() <= floor) break;
    before = `&before=${encodeURIComponent(new Date(new Date(last.createdAt).getTime() + 1).toISOString())}`;
  }
  const all = [...found.values()].reverse();
  const since = all.reduce((t, a) => Math.max(t, new Date(a.createdAt).getTime()), new Date(l.since).getTime());
  return {
    fresh: all.filter(a => !known.has(a.id)),
    since: new Date(since),
    seen: all.filter(a => new Date(a.createdAt).getTime() > since - OVERLAP_MS).map(a => a.id),
  };
}

const QUIET_MS = 60000;
const quieted = new Map();
const quietKey = (channelId, cardId, event) => `${Number(channelId)}|${cardId}|${event}`;

function hush(channelId, cardId, events) {
  const now = Date.now();
  for (const [k, until] of quieted) if (until < now) quieted.delete(k);
  for (const e of events) quieted.set(quietKey(channelId, cardId, e), now + QUIET_MS);
  return (unused = events) => { for (const e of unused) quieted.delete(quietKey(channelId, cardId, e)); };
}

function wasHushed(channelId, a) {
  const k = quietKey(channelId, a.cardId, eventOf(a));
  const until = quieted.get(k);
  quieted.delete(k);
  return !!until && until >= Date.now();
}

async function postedFromChat(channelId, a) {
  if (a.type === 'comment_added' && a.data?.commentId) {
    return (await db.q(
      `SELECT 1 FROM planner_comments pc JOIN messages m ON m.id = pc.message_id
        WHERE pc.comment_id = $1 AND m.channel_id = $2`, [String(a.data.commentId), channelId])).rows.length > 0;
  }
  if (a.type === 'card_created' && a.cardId) {
    return (await db.q(
      `SELECT 1 FROM planner_cards pc JOIN messages m ON m.id = pc.message_id
        WHERE pc.card_id = $1 AND pc.created AND m.channel_id = $2`, [a.cardId, channelId])).rows.length > 0;
  }
  return false;
}

async function pause(l, why) {
  const { rowCount } = await db.q('UPDATE planner_links SET paused = true WHERE id = $1 AND NOT paused', [l.id]);
  if (rowCount) {
    await post(l.channel_id, `Updates from ${link(plain(l.board_title), boardUrl(l.board_id))} stopped because ${why}. Someone on the board can connect it again from this channel’s menu.`);
  }
}

async function pollLink(id) {
  const l = (await db.q(
    `SELECT l.*, u.email, u.name,
       EXISTS (SELECT 1 FROM channel_members cm WHERE cm.channel_id = l.channel_id AND cm.user_id = l.linked_by) AS here
     FROM planner_links l JOIN users u ON u.id = l.linked_by WHERE l.id = $1 AND NOT l.paused`, [id])).rows[0];
  if (!l) return;
  if (!l.here) return pause(l, `${plain(l.name)} left this channel`);
  let news;
  try {
    news = await freshActivity(l, l);
  } catch (e) {
    if (e.status === 404) return pause(l, `${plain(l.name)} can no longer open it`);
    throw e;
  }
  if (!news.fresh.length) return;

  const wanted = [];
  for (const a of news.fresh) {
    const event = eventOf(a);
    if (a.cardId && wasHushed(l.channel_id, a)) continue;
    if (event && l.events.includes(event) && !await postedFromChat(l.channel_id, a)) wanted.push(a);
  }
  const items = coalesce(wanted);
  const posts = [];
  if (items.length > DIGEST_OVER) {
    posts.push({ body: `**${items.length} updates** on ${link(plain(l.board_title), boardUrl(l.board_id))}` });
  } else {
    for (const a of items) {
      let body = describe(l.board_id, a);
      const dlp = await compliance.checkMessageDlp({ id: l.linked_by, email: l.email }, { channelId: Number(l.channel_id), text: body });
      if (dlp.refuse) body = a.cardId ? `There’s an update on ${link(plain(a.issueKey) || 'a card', cardUrl(l.board_id, a.cardId))}` : null;
      if (body) {
        posts.push({
          body, report: dlp.report, comment: a.type === 'comment_added',
          card: a.cardId && { boardId: l.board_id, cardId: a.cardId, key: a.issueKey, created: a.type === 'card_created' },
        });
      }
    }
  }

  const client = await db.pool.connect();
  const q = (s, p) => client.query(s, p);
  const ids = [];
  try {
    await q('BEGIN');
    const moved = await q(
      'UPDATE planner_links SET since = $2, seen = $3 WHERE id = $1 AND NOT paused', [l.id, news.since, news.seen]);
    if (!moved.rowCount) { await q('ROLLBACK'); return; }
    for (const p of posts) {
      const thread = p.comment && (await q(
        `SELECT m.id FROM planner_cards pc JOIN messages m ON m.id = pc.message_id
          WHERE pc.card_id = $1 AND m.channel_id = $2 AND m.parent_id IS NULL AND m.deleted_at IS NULL
            AND m.created_at > now() - interval '14 days' ORDER BY m.id DESC LIMIT 1`, [p.card.cardId, l.channel_id])).rows[0];
      ids.push(await insertPost(q, l.channel_id, p.body, { parentId: thread ? thread.id : null, card: p.card }));
    }
    await q('COMMIT');
  } catch (e) {
    await q('ROLLBACK').catch(() => {});
    throw e;
  } finally {
    client.release();
  }
  for (let i = 0; i < ids.length; i++) {
    posts[i].report?.(ids[i]);
    await announce(l.channel_id, ids[i]);
  }
}

async function pollAll() {
  const { rows } = await db.q('SELECT l.id, l.board_id FROM planner_links l JOIN channels c ON c.id = l.channel_id AND c.archived_at IS NULL WHERE NOT l.paused ORDER BY l.id');
  const next = async () => {
    for (let l = rows.shift(); l; l = rows.shift()) {
      const { id, board_id } = l;
      await onBoard(board_id, () => pollLink(id)).catch(e => {
        if (e.status !== 502) console.error('[chat] planner updates', e);
      });
    }
  };
  await Promise.all([next(), next(), next(), next()]);
}

function start(everyMs = Number(process.env.PLANNER_POLL_MS) || 5000) {
  const tick = () => pollAll()
    .catch(e => console.error('[chat] planner updates', e))
    .finally(() => setTimeout(tick, everyMs).unref());
  setTimeout(tick, everyMs).unref();
}

// ---- replies under a card notice are comments on the card ----
async function cardOfThread(parentId) {
  return (await db.q('SELECT board_id, card_id FROM planner_cards WHERE message_id = $1', [parentId])).rows[0] || null;
}

async function syncReply(who, parentId, messageId, body) {
  const card = parentId && await cardOfThread(parentId);
  if (!card) return null;
  try {
    await onBoard(card.board_id, async () => {
      const c = await planner(who, 'POST', '/api/comments', { cardId: card.card_id, body });
      await db.q('INSERT INTO planner_comments (message_id, comment_id) VALUES ($1,$2)', [messageId, String(c.id)]);
    });
    return null;
  } catch (e) {
    if (!e.status) console.error('[chat] planner comment', e);
    return `Sent here, but not added to the Planner card. ${e.status ? e.message : ''}`.trim();
  }
}

async function syncChange(who, messageId, body) {
  const row = (await db.q('SELECT comment_id FROM planner_comments WHERE message_id = $1', [messageId])).rows[0];
  if (!row) return null;
  try {
    const path = `/api/comments/${row.comment_id}`;
    if (body == null) await planner(who, 'DELETE', path);
    else await planner(who, 'PATCH', path, { body });
    return null;
  } catch (e) {
    if (e.status === 404 && body == null) return null;
    if (!e.status) console.error('[chat] planner comment', e);
    return `Changed here, but not on the Planner card. ${e.status ? e.message : ''}`.trim();
  }
}

// ---- routes ----
async function channelFor(req, res) {
  const id = Number(req.params.id);
  if (!id || !await db.isMember(id, req.user.id)) { res.status(403).json({ error: 'not a member' }); return null; }
  if (req.method !== 'GET') await db.openChannel(id);
  return (await db.q('SELECT id, kind, name, workspace_id FROM channels WHERE id = $1', [id])).rows[0];
}

const uuid = v => { if (!UUID.test(String(v || ''))) throw fail(400, 'Pick a Planner board and list.'); return String(v); };
const eventsOf = v => Array.isArray(v) ? EVENTS.filter(e => v.includes(e)) : DEFAULT_EVENTS;
const linkRow = l => ({
  boardId: l.board_id, title: l.board_title, events: l.events, paused: l.paused, linkedBy: Number(l.linked_by), url: boardUrl(l.board_id),
});

router.get('/boards', wrap(async (req, res) => {
  const rows = await planner(req.identity, 'GET', '/api/boards');
  res.json(rows.map(b => ({ id: String(b.id), title: String(b.title || '') })));
}));

router.get('/boards/:boardId/lists', wrap(async (req, res) => {
  const snap = await planner(req.identity, 'GET', `/api/boards/${uuid(req.params.boardId)}`);
  res.json((snap.lists || []).filter(l => !l.isArchived).map(l => ({ id: String(l.id), title: String(l.title || '') })));
}));

async function people(who, boardId) {
  const [peers, members] = await Promise.all([
    planner(who, 'GET', '/api/users'), planner(who, 'GET', `/api/boards/${uuid(boardId)}/members`),
  ]);
  const me = peers.find(p => p.isMe)?.id;
  const all = new Map(members.map(m => [m.userId, { id: m.userId, name: m.name, isMe: m.userId === me }]));
  for (const p of peers) if (!p.isMind && !all.has(p.id)) all.set(p.id, { id: p.id, name: p.name, isMe: !!p.isMe });
  return [...all.values()].filter(p => p.name).sort((a, b) => b.isMe - a.isMe || a.name.localeCompare(b.name));
}

function sourceNote(ch, root) {
  const where = `${appUrl('chat')}/?ws=${ch.workspace_id}&channel=${ch.id}&msg=${root.id}`;
  return `From ${ch.kind === 'dm' ? 'a direct message' : `#${ch.name}`} in Chat: ${where}${root.id === root.thread ? '' : `&thread=${root.thread}`}`;
}

const previews = new Map();
async function listTitles(who, boardId) {
  const key = `${who.subject}|${boardId}`;
  const hit = previews.get(key);
  if (hit && hit.until > Date.now()) return hit.value;
  const snap = await planner(who, 'GET', `/api/boards/${boardId}`);
  const value = { board: String(snap.board?.title || ''), names: new Map((snap.cards || []).filter(c => c.assignee).map(c => [c.assigneeId, c.assignee.name])), lists: new Map((snap.lists || []).map(l => [String(l.id), String(l.title || '')])) };
  if (previews.size > 500) previews.clear();
  previews.set(key, { value, until: Date.now() + 30000 });
  return value;
}

async function cardView(who, cardId) {
  const c = await planner(who, 'GET', `/api/cards/${uuid(cardId)}`);
  const at = await listTitles(who, String(c.boardId));
  if (c.assigneeId && !at.names.has(c.assigneeId)) {
    for (const p of await people(who, String(c.boardId))) at.names.set(p.id, p.name);
  }
  return {
    id: c.id, boardId: c.boardId, key: c.issueKey || null, title: c.title, list: at.lists.get(String(c.listId)) || '', board: at.board,
    done: !!c.isComplete, dueDate: c.dueDate || null, priority: c.priority || null, members: (c.members || []).map(m => m.name),
    assignee: c.assigneeId ? { id: c.assigneeId, name: at.names.get(c.assigneeId) || 'Someone' } : null, listId: c.listId,
    canChange: c.viewer?.role !== 'observer', url: cardUrl(c.boardId, c.id),
  };
}

router.get('/cards/:cardId', wrap(async (req, res) => {
  res.json(await cardView(req.identity, req.params.cardId));
}));

router.get('/channels/:id', wrap(async (req, res) => {
  const ch = await channelFor(req, res);
  if (!ch) return;
  const { rows } = await db.q('SELECT * FROM planner_links WHERE channel_id = $1 ORDER BY id', [ch.id]);
  res.json({ boards: rows.map(linkRow), events: EVENTS });
}));

async function connectBoard(who, ch, id, wanted) {
  const boardId = uuid(id);
  const events = eventsOf(wanted);
  const now = (await db.q(
    'UPDATE planner_links SET events = $3 WHERE channel_id = $1 AND board_id = $2 AND NOT paused RETURNING *',
    [ch.id, boardId, events])).rows[0];
  if (now) return linkRow(now);

  const board = (await planner(who.identity, 'GET', '/api/boards')).find(b => String(b.id) === boardId);
  if (!board) throw fail(404, 'That board isn’t in Planner any more, or you aren’t on it.');
  const recent = await planner(who.identity, 'GET', `/api/boards/${boardId}/activity?limit=200`);
  const row = (await db.q(
    `INSERT INTO planner_links (channel_id, board_id, board_title, events, linked_by, subject, since, seen)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
     ON CONFLICT (channel_id, board_id) DO UPDATE SET board_title = EXCLUDED.board_title, events = EXCLUDED.events,
       linked_by = EXCLUDED.linked_by, subject = EXCLUDED.subject, since = EXCLUDED.since, seen = EXCLUDED.seen, paused = false
     RETURNING *`,
    [ch.id, boardId, String(board.title || 'Board').slice(0, 200), events, who.user.id, who.identity.subject,
      recent[0] ? new Date(recent[0].createdAt) : new Date(), recent.map(a => a.id)])).rows[0];
  await post(ch.id, `**${plain(who.user.name)}** connected the Planner board ${link(plain(board.title), boardUrl(boardId))}. Its updates appear here, and replies under a card are added to it as comments.`);
  return linkRow(row);
}

router.put('/channels/:id/boards/:boardId', wrap(async (req, res) => {
  const ch = await channelFor(req, res);
  if (!ch) return;
  if (ch.kind === 'dm') return res.status(400).json({ error: 'Boards connect to channels, not direct messages.' });
  res.json(await connectBoard(req, ch, req.params.boardId, (req.body || {}).events));
}));

router.delete('/channels/:id/boards/:boardId', wrap(async (req, res) => {
  const ch = await channelFor(req, res);
  if (!ch) return;
  const row = (await db.q(
    'DELETE FROM planner_links WHERE channel_id = $1 AND board_id = $2 RETURNING *', [ch.id, uuid(req.params.boardId)])).rows[0];
  if (row) await post(ch.id, `**${plain(req.user.name)}** disconnected the Planner board ${link(plain(row.board_title), boardUrl(row.board_id))}.`);
  res.json({ ok: true });
}));

router.post('/channels/:id/cards', wrap(async (req, res) => {
  const ch = await channelFor(req, res);
  if (!ch) return;
  const b = req.body || {};
  const boardId = uuid(b.boardId);
  const listId = uuid(b.listId);
  const title = String(b.title || '').replace(/\s+/g, ' ').trim().slice(0, 300);
  if (!title) return res.status(400).json({ error: 'Give the card a title.' });
  let root = null;
  if (b.messageId) {
    const m = (await db.q(
      'SELECT id, parent_id, channel_id FROM messages WHERE id = $1 AND deleted_at IS NULL', [Number(b.messageId) || 0])).rows[0];
    if (!m || Number(m.channel_id) !== Number(ch.id)) return res.status(404).json({ error: 'That message isn’t here any more.' });
    root = { id: Number(m.id), thread: Number(m.parent_id || m.id) };
  }
  const description = [String(b.description || '').trim().slice(0, 8000), root && sourceNote(ch, root)]
    .filter(Boolean).join('\n\n');

  const out = await onBoard(boardId, async () => {
    const card = await planner(req.identity, 'POST', '/api/cards', { listId, title });
    const id = await savePost(ch.id,
      `**${plain(req.user.name)}** created ${cardLink(card.boardId, { cardId: card.id, issueKey: card.issueKey, cardTitle: card.title })}`,
      { parentId: root && root.thread, card: { boardId: card.boardId, cardId: card.id, key: card.issueKey, created: true } });
    return { card, id };
  });
  await announce(ch.id, out.id);
  let warning = null;
  if (description) {
    await planner(req.identity, 'PATCH', `/api/cards/${out.card.id}`, { description })
      .catch(() => { warning = 'The card was created, but its description wasn’t saved.'; });
  }
  res.json({ id: out.card.id, key: out.card.issueKey, url: cardUrl(out.card.boardId, out.card.id), warning });
}));

router.use((err, req, res, next) => err.status ? res.status(err.status).json({ error: err.message }) : next(err));

module.exports = {
  router, start, pollAll, connectBoard, syncReply, syncChange, describe, coalesce, plain,
  planner, plannerUrl, onBoard, fail, uuid, link, boardUrl, cardLink, cardView, people, sourceNote, hush, appUserId, savePost, announce,
};
