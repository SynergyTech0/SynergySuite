const express = require('express');
const db = require('./db');
const compliance = require('./compliance');
const canvas = require('./canvas');
const planner = require('./planner');
const apps = require('./apps');
const BUILT_IN = require('./template-list');

const { fail } = planner;
const wrap = fn => (req, res, next) => fn(req, res).catch(next);
const MAX = { saved: 100, canvas: 20000, people: 50, lists: 10, cards: 40, apps: 10 };
const PARTS = ['canvas', 'board', 'apps'];
const STATUS = ['todo', 'in_progress', 'done'];

const line = (v, max) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
const list = v => Array.isArray(v) ? v : [];

function boardOf(b) {
  const lists = list(b?.lists).map(l => ({ title: line(l?.title ?? l, 80), ...(STATUS.includes(l?.status) ? { status: l.status } : {}) })).filter(l => l.title).slice(0, MAX.lists);
  if (!lists.length) return null;
  const cards = list(b.cards).map(c => ({ title: line(c?.title, 300), list: Number(c?.list) || 0 }))
    .filter(c => c.title && Number.isInteger(c.list) && c.list >= 0 && c.list < lists.length).slice(0, MAX.cards);
  return { lists, cards };
}

function specOf(b, allowed) {
  const canvasText = String(b.canvas ?? '').replace(/\r\n?/g, '\n').trim();
  if (canvasText.length > MAX.canvas) throw fail(400, `Keep the canvas under ${MAX.canvas.toLocaleString('en-US')} characters.`);
  return {
    topic: line(b.topic, 250),
    private: !!b.private,
    canvas: canvasText,
    people: [...new Set(list(b.people).map(Number))].filter(id => allowed.has(id)).slice(0, MAX.people),
    board: boardOf(b.board),
    apps: list(b.apps).filter(a => apps.forTemplate(a?.app)).slice(0, MAX.apps).map(a => ({
      app: a.app, name: apps.forTemplate(a.app), target: line(a.target, 200), targetName: line(a.targetName, 200),
      ...(Array.isArray(a.events) ? { events: a.events.map(String).slice(0, 20) } : {}),
      ...(a.options && typeof a.options === 'object' ? { options: a.options } : {}),
    })),
  };
}

const named = b => {
  const name = line(b.name, 60);
  if (name.length < 2) throw fail(400, 'Give the template a name.');
  return { name, about: line(b.about, 200), icon: line(b.icon, 16) || '📄' };
};

async function inWorkspace(req, id) {
  const wsId = Number(id);
  if (!wsId || !await db.isWorkspaceMember(wsId, req.user.id)) throw fail(403, 'not a workspace member');
  return wsId;
}

const ROW = `SELECT t.*, u.name AS author, w.created_by AS ws_owner FROM channel_templates t JOIN workspaces w ON w.id = t.workspace_id LEFT JOIN users u ON u.id = t.created_by`;
const mayChange = (t, user) => [t.created_by, t.ws_owner].some(id => id != null && Number(id) === Number(user.id));
const shown = (t, user, allowed) => ({
  id: Number(t.id), name: t.name, about: t.about, icon: t.icon, author: t.author, mine: mayChange(t, user), ...specOf(JSON.parse(t.spec), allowed),
});
const builtIn = t => ({ ...t, builtIn: true, mine: false, ...specOf(t, new Set()) });

async function find(wsId, id, user) {
  const ready = BUILT_IN.find(t => t.id === id);
  if (ready) return builtIn(ready);
  const t = (await db.q(`${ROW} WHERE t.workspace_id = $1 AND t.id = $2`, [wsId, Number(id) || 0])).rows[0];
  if (!t) throw fail(404, 'That template isn’t here any more. Choose another.');
  return shown(t, user, new Set(await db.workspaceMemberIds(wsId)));
}

const filled = (text, { ch, user }) => text
  .replace(/\{\{\s*channel\s*\}\}/gi, () => `#${ch.name}`)
  .replace(/\{\{\s*owner\s*\}\}/gi, () => user.name)
  .replace(/\{\{\s*date\s*\}\}/gi, () => new Date().toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric' }));

const titleOf = name => { const t = name.replace(/[-_]+/g, ' ').trim(); return t.charAt(0).toUpperCase() + t.slice(1); };

async function makeBoard(who, ch, t) {
  const ask = (method, path, body) => planner.planner(who.identity, method, path, body);
  const board = await ask('POST', '/api/boards', { title: titleOf(ch.name) });
  const lists = [];
  let short = null;
  try {
    const have = (await ask('GET', `/api/boards/${board.id}`)).lists || [];
    for (const [i, l] of t.board.lists.entries()) {
      const statusCategory = l.status || (i === 0 ? 'todo' : i === t.board.lists.length - 1 ? 'done' : 'in_progress');
      const made = have[i]
        ? await ask('PATCH', `/api/lists/${have[i].id}`, { title: l.title, statusCategory })
        : await ask('POST', '/api/lists', { boardId: board.id, title: l.title, statusCategory });
      lists.push(made.id);
    }
    for (const l of have.slice(t.board.lists.length)) await ask('PATCH', `/api/lists/${l.id}`, { isArchived: true });
    for (const c of t.board.cards) await ask('POST', '/api/cards', { listId: lists[c.list], title: filled(c.title, { ch, user: who.user }) });
  } catch (e) { short = e; }
  await planner.connectBoard(who, ch, String(board.id));
  if (short) throw fail(502, `The board was made, but not everything was added to it. ${short.message}`);
}

async function fillCanvas(who, ch, t) {
  const edit = { add: filled(t.canvas, { ch, user: who.user }) };
  const dlp = await canvas.checkEdit(who.user, ch.id, edit);
  if (dlp.refuse) throw fail(dlp.refuse.status, dlp.refuse.body.error);
  await canvas.content(ch.id, who.user, edit);
  dlp.report();
}

async function apply(req, ch, t, parts) {
  const who = { identity: req.identity, user: req.user };
  const want = PARTS.filter(p => parts ? list(parts).includes(p) : true);
  const jobs = [];
  if (want.includes('canvas') && t.canvas) jobs.push(['Canvas', () => fillCanvas(who, ch, t)]);
  if (want.includes('board') && t.board) jobs.push(['Planner board', () => makeBoard(who, ch, t)]);
  if (want.includes('apps')) for (const a of t.apps) jobs.push([a.name, () => apps.addApp(who, ch, a.app, a)]);
  const done = await Promise.allSettled(jobs.map(([, fn]) => fn()));
  const problems = [];
  done.forEach((d, i) => {
    if (d.status === 'fulfilled') return;
    if (!d.reason.status) console.error('[chat] template', jobs[i][0], d.reason);
    problems.push({ part: jobs[i][0], message: d.reason.status ? d.reason.message : 'Something went wrong.' });
  });
  return { made: jobs.map(([name]) => name).filter((_, i) => done[i].status === 'fulfilled'), problems };
}

// ---- routes ----
const router = express.Router();

router.get('/templates', wrap(async (req, res) => {
  const wsId = await inWorkspace(req, req.query.ws);
  const allowed = new Set(await db.workspaceMemberIds(wsId));
  const { rows } = await db.q(`${ROW} WHERE t.workspace_id = $1 ORDER BY lower(t.name), t.id`, [wsId]);
  res.json({ templates: [...BUILT_IN.map(builtIn), ...rows.map(t => shown(t, req.user, allowed))], apps: apps.templateApps() });
}));

router.get('/channels/:id/template', wrap(async (req, res) => {
  const id = Number(req.params.id);
  if (!id || !await db.isMember(id, req.user.id)) throw fail(403, 'not a member');
  const ch = (await db.q(`SELECT * FROM channels WHERE id = $1 AND kind <> 'dm'`, [id])).rows[0];
  if (!ch) throw fail(400, 'Templates are made from channels, not direct messages.');
  const allowed = new Set(await db.workspaceMemberIds(ch.workspace_id));
  const missed = [];
  let text = ch.canvas_url ? await canvas.content(id, req.user).then(c => c.markdown, e => { missed.push(`Canvas: ${e.message}`); return ''; }) : '';
  for (const p of (await canvas.wanted(id)).people) text = String(text).replaceAll(`@${p.name}`, p.name);
  text = String(text).replace(new RegExp(`#${ch.name.replace(/[^\w]/g, '\\$&')}(?![\\w-])`, 'g'), '{{channel}}');
  const link = (await db.q('SELECT board_id FROM planner_links WHERE channel_id = $1 ORDER BY id LIMIT 1', [id])).rows[0];
  const snap = link && await planner.planner(req.identity, 'GET', `/api/boards/${link.board_id}`).catch(e => { missed.push(`Planner board: ${e.message}`); });
  const linked = (await db.q('SELECT app, target, target_name, events, options FROM app_links WHERE channel_id = $1 AND NOT paused ORDER BY id', [id])).rows;
  res.json({
    name: titleOf(ch.name), about: '', icon: '📄', missed,
    ...specOf({
      topic: ch.topic, private: ch.kind === 'private',
      canvas: String(text || '').slice(0, MAX.canvas).replace(/^(\s*- \[)x\]/gim, '$1 ]'),
      people: (await db.memberIds(id)).filter(u => u !== Number(req.user.id)),
      board: snap && { lists: (snap.lists || []).filter(l => !l.isArchived).map(l => ({ title: l.title, status: l.statusCategory })), cards: [] },
      apps: linked.filter(l => !l.target.startsWith('mine:')).map(l => ({ app: l.app, target: l.target, targetName: l.target_name, events: l.events, options: typeof l.options === 'string' ? JSON.parse(l.options) : l.options })),
    }, allowed),
  });
}));

async function save(req, res, wsId, t) {
  const b = req.body || {};
  const ids = await db.workspaceMemberIds(wsId);
  const { name, about, icon } = named(b);
  const spec = specOf(b, new Set(ids));
  const recipients = (await db.q('SELECT u.email FROM users u JOIN workspace_members wm ON wm.user_id = u.id WHERE wm.workspace_id = $1 AND u.id <> $2', [wsId, req.user.id])).rows.map(r => r.email);
  const dlp = await compliance.checkTextDlp(req.user, {
    text: [name, about, spec.topic, spec.canvas, ...(spec.board ? [...spec.board.lists, ...spec.board.cards].map(x => x.title) : [])].join('\n'),
    recipients, title: `Channel template “${name}”`, override: b.dlpOverride,
  });
  if (dlp.refuse) return res.status(dlp.refuse.status).json(dlp.refuse.body);
  const values = [name, about, icon, JSON.stringify(spec)];
  const { rows } = t
    ? await db.q('UPDATE channel_templates SET name = $2, about = $3, icon = $4, spec = $5, updated_at = now() WHERE id = $1 RETURNING id', [t.id, ...values])
    : await db.q('INSERT INTO channel_templates (workspace_id, created_by, name, about, icon, spec) VALUES ($1,$2,$3,$4,$5,$6) RETURNING id', [wsId, req.user.id, ...values]);
  if (!rows[0]) throw fail(404, 'That template isn’t here any more.');
  dlp.report();
  res.json(await find(wsId, rows[0].id, req.user));
}

async function ownTemplate(req) {
  const t = (await db.q(`${ROW} WHERE t.id = $1`, [Number(req.params.id) || 0])).rows[0];
  if (!t || !await db.isWorkspaceMember(t.workspace_id, req.user.id)) throw fail(404, 'That template isn’t here any more.');
  if (!mayChange(t, req.user)) throw fail(403, 'Only the person who made this template can change it. You can save your own copy.');
  return t;
}

router.post('/templates', wrap(async (req, res) => {
  const wsId = await inWorkspace(req, req.body?.workspaceId);
  if ((await db.q('SELECT count(*)::int AS n FROM channel_templates WHERE workspace_id = $1', [wsId])).rows[0].n >= MAX.saved) throw fail(400, `A workspace can have ${MAX.saved} templates. Delete one first.`);
  return save(req, res, wsId);
}));

router.put('/templates/:id', wrap(async (req, res) => {
  const t = await ownTemplate(req);
  return save(req, res, Number(t.workspace_id), t);
}));

router.delete('/templates/:id', wrap(async (req, res) => {
  const t = await ownTemplate(req);
  await db.q('DELETE FROM channel_templates WHERE id = $1', [t.id]);
  res.json({ ok: true });
}));

router.use((err, req, res, next) => err.status ? res.status(err.status).json({ error: err.message }) : next(err));

module.exports = { router, find, apply, specOf, filled };
