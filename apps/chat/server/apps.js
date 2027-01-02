const express = require('express');
const db = require('./db');
const hub = require('./ws');
const compliance = require('./compliance');
const { appUrl } = require('@synergy/config');
const { announce, onBoard, plain, link, fail } = require('./planner');
const { SOURCES } = require('./app-sources');
const github = require('./github');
const { randomUUID } = require('node:crypto');

const router = express.Router();
const wrap = fn => (req, res, next) => fn(req, res).catch(next);
const DIGEST_OVER = 10;
const MAX_PUSHED = 25;
const BASE_POLL = 5000;
const KEPT_BACK = 'your organization’s rules keep the details out of this channel';

const inOrder = (linkId, fn) => onBoard(`app:${linkId}`, fn);
const source = id => { if (!Object.hasOwn(SOURCES, id)) throw fail(404, 'There’s no app by that name.'); return SOURCES[id]; };
const json = v => typeof v === 'string' ? JSON.parse(v) : v || {};

const appUsers = new Map();
function appUser(id) {
  const s = SOURCES[id];
  if (!appUsers.has(id)) {
    appUsers.set(id, db.q(
      `INSERT INTO users (email, name, color, is_app) VALUES ($1,$2,$3,true)
       ON CONFLICT (email) DO UPDATE SET is_app = true RETURNING id, name, color, is_app`, [`${id}@apps.invalid`, s.name, s.color])
      .then(r => r.rows[0], e => { appUsers.delete(id); throw e; }));
  }
  return appUsers.get(id);
}

async function insert(q, app, channelId, body, { parentId = null, item } = {}) {
  const { rows } = await q(
    'INSERT INTO messages (channel_id, user_id, parent_id, body) VALUES ($1,$2,$3,$4) RETURNING id',
    [channelId, (await appUser(app)).id, parentId, body.slice(0, 8000)]);
  const id = Number(rows[0].id);
  if (item) await q('INSERT INTO app_items (message_id, app, kind, item_id) VALUES ($1,$2,$3,$4)', [id, app, item.kind, item.id]);
  return id;
}

async function post(app, channelId, body, opts) {
  const id = await insert(db.q, app, channelId, body, opts);
  await announce(channelId, id);
  return id;
}

// ---- updates ----
const LINK = `SELECT l.*, u.email, u.name,
    EXISTS (SELECT 1 FROM channel_members cm WHERE cm.channel_id = l.channel_id AND cm.user_id = l.linked_by) AS here
  FROM app_links l JOIN users u ON u.id = l.linked_by`;
const loadLink = async id => {
  const l = (await db.q(`${LINK} WHERE l.id = $1 AND NOT l.paused`, [id])).rows[0];
  return l && { ...l, state: json(l.state), options: json(l.options) };
};
const titled = l => l.target_name ? `${SOURCES[l.app].name} (${plain(l.target_name)})` : SOURCES[l.app].name;

async function pause(l, why) {
  const { rowCount } = await db.q('UPDATE app_links SET paused = true WHERE id = $1 AND NOT paused', [l.id]);
  if (rowCount) await post(l.app, l.channel_id, `Updates from ${titled(l)} stopped because ${why}. Someone here can add it again from this channel’s menu.`);
}

async function pollLink(id) {
  const l = await loadLink(id);
  if (!l || !SOURCES[l.app]) return;
  if (!l.here) return pause(l, `${plain(l.name)} left this channel`);
  const s = SOURCES[l.app];
  let news;
  try {
    news = await s.poll(l, l);
  } catch (e) {
    if (e.status === 403 || e.status === 404) return pause(l, `${plain(l.name)} can no longer open it`);
    throw e;
  }
  await publish(l, news);
}

async function publish(l, news) {
  const s = SOURCES[l.app];
  const wanted = news.out.filter(o => l.events.includes(o.event));
  let posts = [];
  if (wanted.length > DIGEST_OVER) posts = [{ body: `**${wanted.length} updates** in ${link(s.name, s.url || appUrl(l.app))}` }];
  else {
    for (const o of wanted) {
      const dlp = await compliance.checkMessageDlp({ id: l.linked_by, email: l.email }, { channelId: Number(l.channel_id), text: o.body });
      posts.push(dlp.refuse
        ? { body: `There’s an update in ${link(s.name, s.url || appUrl(l.app))}, but ${KEPT_BACK}.` }
        : { ...o, report: dlp.report });
    }
  }
  const before = JSON.stringify(l.state);
  const after = JSON.stringify(news.state);
  if (before === after && !posts.length) return 0;

  const client = await db.pool.connect();
  const q = (t, p) => client.query(t, p);
  const ids = [];
  try {
    await q('BEGIN');
    if (!(await q('UPDATE app_links SET state = $2 WHERE id = $1 AND NOT paused', [l.id, after])).rowCount) { await q('ROLLBACK'); return 0; }
    for (const p of posts) {
      const root = p.thread && (await q(
        `SELECT m.id FROM app_items i JOIN messages m ON m.id = i.message_id
          WHERE i.app = $1 AND i.kind = $2 AND i.item_id = $3 AND m.channel_id = $4 AND m.parent_id IS NULL AND m.deleted_at IS NULL
            AND m.created_at > now() - interval '14 days' ORDER BY m.id DESC LIMIT 1`, [l.app, p.item.kind, p.item.id, l.channel_id])).rows[0];
      ids.push(await insert(q, l.app, l.channel_id, p.body, { parentId: root ? root.id : null, item: root ? undefined : p.item }));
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
    if (posts[i].item) await changed(l.channel_id, l.app, posts[i].item);
  }
  return ids.length;
}

const fromGithub = github.incoming((linkId, e) => inOrder(linkId, async () => {
  const l = await loadLink(linkId);
  if (!l) throw fail(410, 'GitHub was removed from this channel, or its updates have stopped.');
  if (!l.here) {
    await pause(l, `${plain(l.name)} left this channel`);
    throw fail(410, 'The person who added GitHub left the channel.');
  }
  await db.openChannel(l.channel_id);
  if (github.seen(l.state, e.delivery)) return 0;
  if (e.out && l.events.includes(e.out.event) && require('./hooks').tooMany(`github:${l.id}`)) throw fail(429, 'Too many events. Try again in a minute.');
  const first = !l.target_name && e.from;
  if (first) {
    await db.q('UPDATE app_links SET target_name = $2 WHERE id = $1', [l.id, e.from]);
    await post('github', l.channel_id, `GitHub is connected to **${e.from}**, added by **${plain(l.name)}**. Everyone in this channel sees its updates.`);
  }
  return (first ? 1 : 0) + await publish(l, { state: github.remember(l.state, e.delivery), out: e.out ? [e.out] : [] });
}));

async function addGithub(req, ch, events) {
  if ((await db.q(`SELECT 1 FROM app_links WHERE channel_id = $1 AND app = 'github'`, [ch.id])).rowCount >= MAX_PUSHED) throw fail(400, `A channel can have ${MAX_PUSHED} GitHub addresses.`);
  const id = Number((await db.q(
    `INSERT INTO app_links (channel_id, app, target, events, linked_by, subject, since) VALUES ($1,'github',$2,$3,$4,$5,now()) RETURNING id`,
    [ch.id, randomUUID(), events, req.user.id, req.identity.subject || req.identity.email])).rows[0].id);
  const setup = await github.open(id);
  await hub.broadcastChannel(Number(ch.id), { type: 'app.updated', app: { ...await appUser('github'), channel_id: null } });
  return { ...linkRow((await db.q('SELECT * FROM app_links WHERE id = $1', [id])).rows[0]), setup };
}

const changed = (channelId, app, item) => hub.broadcastChannel(Number(channelId), { type: 'app.item', item: `${app}:${item.kind}:${item.id}` });

const due = new Map();
async function pollAll(everyMs) {
  const { rows } = await db.q('SELECT l.id, l.app FROM app_links l JOIN channels c ON c.id = l.channel_id AND c.archived_at IS NULL WHERE NOT l.paused ORDER BY l.id');
  const now = Date.now();
  const ready = rows.filter(r => SOURCES[r.app]?.poll && (due.get(String(r.id)) || 0) <= now);
  const live = new Set(rows.map(r => String(r.id)));
  for (const id of due.keys()) if (!live.has(id)) due.delete(id);
  const next = async () => {
    for (let r = ready.shift(); r; r = ready.shift()) {
      const { id, app } = r;
      due.set(String(id), now + SOURCES[app].every * everyMs / BASE_POLL - everyMs / 2);
      await inOrder(id, () => pollLink(id)).catch(e => {
        if (e.status !== 502) console.error(`[chat] ${app} updates`, e);
      });
    }
  };
  await Promise.all([next(), next(), next(), next()]);
}

function start(everyMs = Number(process.env.APPS_POLL_MS) || BASE_POLL) {
  const tick = () => pollAll(everyMs)
    .catch(e => console.error('[chat] app updates', e))
    .finally(() => setTimeout(tick, everyMs).unref());
  setTimeout(tick, everyMs).unref();
}

// ---- "@Desk", "@CRM", "@Calendar", "@Status" ----
const ASKED = /^@(desk|crm|calendar|status)(?![\w-])[:,]?\s*([\s\S]*)$/i;

async function answer(who, user, msg, app, text) {
  const channelId = Number(msg.channel_id);
  const s = SOURCES[app];
  const parentId = Number(msg.parent_id || msg.id);
  const { rows } = await db.q(`${LINK} WHERE l.channel_id = $1 AND l.app = $2 AND NOT l.paused ORDER BY l.id`, [channelId, app]);
  const links = rows.filter(l => l.here).map(l => ({ target: l.target, who: l }));
  let out;
  try {
    out = links.length ? await s.ask(who, text.trim().slice(0, 300), links)
      : { body: `${s.name} isn’t in this channel. Add it from the channel’s menu, under “Add an app”.` };
  } catch (e) {
    if (!e.status) console.error(`[chat] ${app} answer`, e);
    out = { body: e.status ? e.message : 'Something went wrong. Try again in a moment.' };
  }
  const dlp = await compliance.checkMessageDlp(user, { channelId, text: out.body, reply: true });
  const id = await post(app, channelId, dlp.refuse ? `I found something, but ${KEPT_BACK}.` : out.body, { parentId, item: dlp.refuse ? undefined : out.item });
  dlp.report?.(id);
}

async function take(who, user, msg) {
  const m = ASKED.exec(String(msg.body).trim());
  if (!m || String(user.email).endsWith('.invalid')) return false;
  const ch = (await db.q('SELECT kind FROM channels WHERE id = $1', [msg.channel_id])).rows[0];
  if (!ch || ch.kind === 'dm') return false;
  answer(who, user, msg, m[1].toLowerCase(), m[2]).catch(e => console.error('[chat] app answer', e));
  return true;
}

// ---- routes ----
async function channelFor(req) {
  const id = Number(req.params.id);
  if (!id || !await db.isMember(id, req.user.id)) throw fail(403, 'You aren’t in this channel.');
  if (req.method !== 'GET') await db.openChannel(id);
  const ch = (await db.q('SELECT id, kind FROM channels WHERE id = $1', [id])).rows[0];
  if (ch.kind === 'dm') throw fail(400, 'Apps are added to channels, not direct messages.');
  return ch;
}

const catalog = () => Object.entries(SOURCES).map(([id, s]) => ({
  id, name: s.name, about: s.about, color: s.color, defaults: s.defaults, targets: !!s.targets, pushed: !!s.pushed, events: s.events.map(([key, label]) => ({ id: key, label })),
}));
const linkRow = l => ({
  id: Number(l.id), app: l.app, target: l.target, targetName: l.target_name, events: l.events, paused: l.paused,
  linkedBy: Number(l.linked_by), options: SOURCES[l.app].optionsOf ? SOURCES[l.app].optionsOf(json(l.options)) : {},
});

router.get('/channels/:id', wrap(async (req, res) => {
  const ch = await channelFor(req);
  const { rows } = await db.q('SELECT * FROM app_links WHERE channel_id = $1 ORDER BY id', [ch.id]);
  res.json({ apps: catalog(), links: rows.filter(l => SOURCES[l.app]).map(linkRow) });
}));

router.get('/:app/targets', wrap(async (req, res) => {
  const s = source(req.params.app);
  res.json(s.targets ? await s.targets(req.identity, req.user) : []);
}));

async function addApp(req, ch, app, b) {
  const s = source(app);
  const events = Array.isArray(b.events) ? s.events.map(([id]) => id).filter(id => b.events.includes(id)) : s.defaults;
  const options = s.optionsOf ? s.optionsOf(b.options) : {};
  if (s.pushed && !b.target) return addGithub(req, ch, events);
  const target = s.targets || s.pushed ? String(b.target || '').slice(0, 200) : '';
  const same = (await db.q('SELECT * FROM app_links WHERE channel_id = $1 AND app = $2 AND target = $3', [ch.id, app, target])).rows[0];
  if (same && !same.paused && (Number(same.linked_by) === Number(req.user.id) || events.every(e => same.events.includes(e)))) {
    const row = (await db.q('UPDATE app_links SET events = $2, options = $3 WHERE id = $1 RETURNING *', [same.id, events, JSON.stringify(options)])).rows[0];
    if (row) return linkRow(row);
  }
  if (s.pushed) throw same && !same.paused ? fail(403, 'Only the person who added it can turn on more updates.') : fail(409, 'Remove this one, then add GitHub again to get a new address.');
  let targetName = '';
  if (s.targets) {
    const t = (await s.targets(req.identity, req.user)).find(x => x.id === target);
    if (!t) throw fail(404, 'Pick a calendar you can open.');
    targetName = target.startsWith('mine:') ? `${req.user.name}’s calendar` : t.name;
  }
  const since = new Date();
  const first = await s.connect({ ...req.identity }, target);
  const save = () => db.q(
    `INSERT INTO app_links (channel_id, app, target, target_name, events, options, linked_by, subject, state, since)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
     ON CONFLICT (channel_id, app, target) DO UPDATE SET target_name = EXCLUDED.target_name, events = EXCLUDED.events, options = EXCLUDED.options,
       linked_by = EXCLUDED.linked_by, subject = EXCLUDED.subject, state = EXCLUDED.state, since = EXCLUDED.since, paused = false
     RETURNING *`,
    [ch.id, app, target, targetName.slice(0, 200), events, JSON.stringify(options), req.user.id, req.identity.subject || req.identity.email, JSON.stringify(first.state), since]);
  const row = (await (same ? inOrder(same.id, save) : save())).rows[0];
  await hub.broadcastChannel(Number(ch.id), { type: 'app.updated', app: { ...await appUser(app), channel_id: null } });
  if (!same || same.paused) {
    await post(app, ch.id, [`**${plain(req.user.name)}** added ${titled(row)} to this channel. Everyone here sees its updates.`, first.note, s.hint].filter(Boolean).join(' '));
  }
  return linkRow(row);
}

router.put('/channels/:id/:app', wrap(async (req, res) => {
  res.json(await addApp(req, await channelFor(req), req.params.app, req.body || {}));
}));

router.delete('/channels/:id/links/:link', wrap(async (req, res) => {
  const ch = await channelFor(req);
  const row = (await db.q('DELETE FROM app_links WHERE channel_id = $1 AND id = $2 RETURNING *', [ch.id, Number(req.params.link) || 0])).rows[0];
  if (row && SOURCES[row.app] && (row.target_name || !SOURCES[row.app].pushed)) await post(row.app, ch.id, `**${plain(req.user.name)}** removed ${titled(row)} from this channel.`);
  res.json({ ok: true });
}));

async function itemFor(req) {
  const row = (await db.q(
    `SELECT i.app, i.kind, i.item_id AS id, m.id AS message_id, m.parent_id, m.channel_id FROM app_items i JOIN messages m ON m.id = i.message_id
      WHERE m.id = $1 AND m.deleted_at IS NULL`, [Number(req.params.message) || 0])).rows[0];
  if (!row || !await db.isMember(Number(row.channel_id), req.user.id)) throw fail(404, 'That message isn’t here any more.');
  const s = source(row.app);
  if (!s.view) throw fail(404, 'There’s nothing more to show.');
  return { ...row, s };
}

async function shown(who, it, warning) {
  const view = await it.s.view(who, it, await it.s.load(who, it));
  return { ...view, warning: warning || null };
}

async function change(req, it, fn) {
  await db.openChannel(it.channel_id);
  const links = (await db.q('SELECT id FROM app_links WHERE channel_id = $1 AND app = $2 AND NOT paused ORDER BY id', [it.channel_id, it.app])).rows;
  const run = async () => {
    const out = await fn();
    const fresh = await it.s.load(req.identity, it).catch(() => null);
    if (fresh) {
      for (const { id } of links) {
        const l = await loadLink(id);
        if (!l) continue;
        it.s.patch(l.state, it, fresh);
        await db.q('UPDATE app_links SET state = $2 WHERE id = $1', [id, JSON.stringify(l.state)]);
      }
    }
    return out;
  };
  return links.length ? inOrder(links[0].id, run) : run();
}

async function tell(req, it, said) {
  const id = await post(it.app, it.channel_id, `**${plain(req.user.name)}** ${said}`, { parentId: Number(it.parent_id || it.message_id) });
  await changed(it.channel_id, it.app, it);
  return id;
}

router.get('/messages/:message', wrap(async (req, res) => {
  res.json(await shown(req.identity, await itemFor(req)));
}));

router.patch('/messages/:message', wrap(async (req, res) => {
  const it = await itemFor(req);
  const b = req.body || {};
  const said = await change(req, it, () => it.s.act(req.identity, it, String(b.action || ''), String(b.value ?? '').slice(0, 320)));
  await tell(req, it, said);
  res.json(await shown(req.identity, it));
}));

router.post('/messages/:message/reply', wrap(async (req, res) => {
  const it = await itemFor(req);
  if (!it.s.reply) throw fail(400, 'You can’t answer that from here.');
  const body = String((req.body || {}).body || '').trim().slice(0, 8000);
  if (!body) throw fail(400, 'Write something first.');
  const dlp = await compliance.checkMessageDlp(req.user, { channelId: Number(it.channel_id), text: body, reply: true });
  if (dlp.refuse) throw fail(422, `${dlp.refuse.body.error || 'Your organization’s rules don’t allow that here.'} You can answer in ${it.s.name} instead.`);
  const out = await change(req, it, () => it.s.reply(req.identity, it, body, (req.body || {}).email === true));
  dlp.report?.(await tell(req, it, out.said));
  res.json(await shown(req.identity, it, out.warning));
}));

router.use((err, req, res, next) => err.status ? res.status(err.status).json({ error: err.message }) : next(err));

const forTemplate = app => Object.hasOwn(SOURCES, app) && !SOURCES[app].pushed ? SOURCES[app].name : null;
const templateApps = () => catalog().filter(a => !a.pushed && !a.targets).map(({ id, name, about }) => ({ id, name, about }));

module.exports = { router, addApp, forTemplate, templateApps, start, pollAll, take, github: fromGithub, APP_NAMES: Object.values(SOURCES).map(s => s.name) };
