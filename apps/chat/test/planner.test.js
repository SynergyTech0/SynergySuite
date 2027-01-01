const test = require('node:test');
const assert = require('node:assert');
const http = require('node:http');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { spawn } = require('node:child_process');
const { createDb } = require('@synergy/db');
const { describe, coalesce } = require('../server/planner');

const url = process.env.TEST_DATABASE_URL;
const SECRET = 'test-proxy-secret';
const PORT = 5400 + (process.pid % 500);
const board = randomUUID();
const todo = randomUUID();
const done = randomUUID();

test('words an update and folds a completing move into one line', () => {
  const at = '2027-01-01T10:00:00.000Z';
  const base = { cardId: 'c1', createdAt: at, actor: 'Ann', issueKey: 'LT-1', cardTitle: 'Fix [the] *door*' };
  const items = coalesce([
    { ...base, type: 'card_updated', data: { field: 'isComplete', from: false, to: true } },
    { ...base, type: 'card_moved', data: { from: 'To Do', to: 'Done' } },
  ]);
  assert.equal(items.length, 1);
  const text = describe('b1', items[0]);
  assert.match(text, /^\*\*Ann\*\* moved \[LT-1 Fix \(the\) door\]\(\S+\/b\/b1\?card=c1\) from To Do to \*\*Done\*\* and completed it$/);
  assert.match(describe('b1', { ...base, type: 'comment_added', data: { excerpt: 'hi @[Ben B](0b6f1c3e-2a4d-4f5e-8a9b-1c2d3e4f5a6b)\nthere' } }), /\n> hi @Ben B there$/);
});

function fakePlanner() {
  const s = { cards: [], activity: [], comments: [], members: new Set(['ann@example.com', 'ben@example.com']), readers: new Set(), bad: 0, tick: Date.now() };
  s.log = (type, actor, card, data = {}) => s.activity.unshift({
    id: randomUUID(), type, data, createdAt: new Date(s.tick += 5).toISOString(), cardId: card?.id ?? null,
    actor, cardTitle: card?.title, issueKey: card?.issueKey,
  });
  s.server = http.createServer(async (req, res) => {
    let raw = '';
    for await (const c of req) raw += c;
    const body = raw ? JSON.parse(raw) : {};
    const send = (code, v) => { res.writeHead(code, { 'content-type': 'application/json' }); res.end(JSON.stringify(v)); };
    if (req.headers['x-proxy-auth-secret'] !== SECRET) { s.bad++; return send(404, {}); }
    const who = req.headers['x-auth-request-email'];
    const name = req.headers['x-auth-request-preferred-username'];
    if (req.headers['x-auth-request-user'] !== `sub-${who}`) { s.bad++; return send(404, {}); }
    const u = new URL(req.url, 'http://x');
    const at = `${req.method} ${u.pathname}`;
    if (at === 'GET /api/boards') return send(200, s.members.has(who) ? [{ id: board, title: 'Launch' }] : []);
    if (!s.members.has(who)) return send(404, { error: 'not found' });
    if (req.method !== 'GET' && s.readers.has(who)) return send(403, {});
    if (at === `GET /api/boards/${board}`) return send(200, { board: { id: board, title: 'Launch' }, lists: [{ id: todo, title: 'To Do' }, { id: done, title: 'Done' }], cards: s.cards });
    if (at === `GET /api/boards/${board}/activity`) {
      const before = u.searchParams.get('before');
      return send(200, s.activity.filter(a => !before || new Date(a.createdAt) < new Date(before)).slice(0, Number(u.searchParams.get('limit')) || 50));
    }
    if (at === 'POST /api/cards') {
      const card = { id: randomUUID(), boardId: board, listId: body.listId, title: body.title, issueKey: `LT-${s.cards.length + 1}` };
      s.cards.push(card); s.log('card_created', name, card);
      return send(201, card);
    }
    if (at === 'POST /api/comments') {
      const c = { id: randomUUID(), cardId: body.cardId, body: body.body, who };
      s.comments.push(c); s.log('comment_added', name, s.cards.find(x => x.id === c.cardId), { commentId: c.id, excerpt: c.body });
      return send(201, c);
    }
    const id = u.pathname.split('/')[3];
    const card = s.cards.find(c => c.id === id);
    const comment = s.comments.find(c => c.id === id);
    if (at.startsWith('GET /api/cards/') && card) return send(200, card);
    if (at.startsWith('PATCH /api/cards/') && card) { Object.assign(card, body); return send(200, card); }
    if (at.startsWith('PATCH /api/comments/') && comment) { comment.body = body.body; return send(200, comment); }
    if (at.startsWith('DELETE /api/comments/') && comment) { s.comments.splice(s.comments.indexOf(comment), 1); return send(200, { ok: true }); }
    return send(404, {});
  });
  return s;
}

test('planner boards in channels', { skip: !url && 'TEST_DATABASE_URL not set' }, async t => {
  const name = `chat_planner_${process.pid}`;
  const admin = createDb({ connectionString: url });
  await admin.q(`DROP DATABASE IF EXISTS ${name}`);
  await admin.q(`CREATE DATABASE ${name}`);
  const dbUrl = Object.assign(new URL(url), { pathname: `/${name}` }).toString();
  const db = createDb({ connectionString: dbUrl });
  const p = fakePlanner();
  await new Promise(r => p.server.listen(0, '127.0.0.1', r));
  const child = spawn(process.execPath, [path.join(__dirname, '..', 'server', 'index.js')], {
    env: {
      ...process.env, DATABASE_URL: dbUrl, PORT: String(PORT), PROXY_SHARED_SECRET: SECRET, SUITE_DOMAIN: 'example.com',
      NODE_ENV: 'test', DEV_USER_EMAIL: '', PLANNER_POLL_MS: '100', PLANNER_INTERNAL_URL: `http://127.0.0.1:${p.server.address().port}`,
    },
    stdio: 'inherit',
  });
  t.after(async () => {
    if (child.exitCode == null) await new Promise(r => { child.once('exit', r); child.kill(); });
    p.server.closeAllConnections(); p.server.close();
    await db.close();
    await admin.q(`DROP DATABASE IF EXISTS ${name}`);
    await admin.close();
  });
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const until = async (what, fn, tries = 60) => {
    for (let i = 0; i < tries; i++) { const v = await fn(); if (v) return v; await sleep(100); }
    throw new Error(`timed out: ${what}`);
  };
  await until('server', () => fetch(`http://127.0.0.1:${PORT}/healthz`).then(r => r.ok, () => false), 200);

  const as = person => async (method, route, body) => {
    const email = `${person}@example.com`;
    const r = await fetch(`http://127.0.0.1:${PORT}/api${route}`, {
      method, body: body && JSON.stringify(body),
      headers: { 'content-type': 'application/json', 'x-proxy-auth-secret': SECRET, 'x-auth-request-email': email, 'x-auth-request-user': `sub-${email}`, 'x-auth-request-preferred-username': person },
    });
    return { status: r.status, body: await r.json().catch(() => null) };
  };
  const [ann, ben, cat] = ['ann', 'ben', 'cat'].map(as);
  const me = (await ann('GET', '/me')).body;
  const ids = { ben: (await ben('GET', '/me')).body.me.id, cat: (await cat('GET', '/me')).body.me.id };
  const ch = Number((await ann('POST', '/channels', { name: 'launch', workspaceId: me.activeWorkspace })).body.id);
  for (const userId of Object.values(ids)) await ann('POST', `/channels/${ch}/invite`, { userId });
  const top = async () => (await ann('GET', `/channels/${ch}/messages`)).body;
  const thread = async id => (await ann('GET', `/channels/${ch}/messages?parent=${id}`)).body;
  const quiet = async () => { await sleep(500); return top(); };

  p.cards.push({ id: randomUUID(), boardId: board, listId: todo, title: 'Old card', issueKey: 'LT-1' });
  p.log('card_created', 'Ann', p.cards[0]);

  await t.test('only someone on the board can connect it, and old activity stays out', async () => {
    assert.equal((await cat('PUT', `/planner/channels/${ch}/boards/${board}`, {})).status, 404);
    assert.equal((await ann('PUT', `/planner/channels/${ch}/boards/nope`, {})).status, 400);
    const r = await ann('PUT', `/planner/channels/${ch}/boards/${board}`, {});
    assert.equal(r.status, 200);
    assert.deepEqual(r.body.events, ['created', 'moved', 'done', 'comments']);
    const list = await quiet();
    assert.equal(list.length, 1);
    assert.match(list[0].body, /connected the Planner board \[Launch\]\(https:\/\/planner\.example\.com\/b\//);
  });

  let notice;
  await t.test('updates are posted once, by the Planner app', async () => {
    p.log('card_moved', 'Ben', p.cards[0], { from: 'To Do', to: 'Done' });
    p.log('due_changed', 'Ben', p.cards[0], { to: '2027-02-01' });
    notice = await until('notice', async () => (await top()).find(m => m.body.includes('moved')));
    const list = await quiet();
    assert.equal(list.length, 2);
    assert.equal(notice.planner.cardId, p.cards[0].id);
    const apps = (await ann('GET', '/me')).body;
    assert.equal(apps.apps.find(a => a.id === notice.user_id).name, 'Planner');
    assert.ok(!apps.directory.some(u => u.id === notice.user_id) && !apps.users.some(u => u.id === notice.user_id));
    assert.equal((await ann('POST', `/channels/${ch}/invite`, { userId: notice.user_id })).status, 404);
  });

  await t.test('a reply is a comment by that person, and does not echo', async () => {
    const r = await ben('POST', `/channels/${ch}/messages`, { body: 'Nice work', parentId: notice.id });
    assert.equal(r.body.notice, undefined);
    assert.deepEqual(p.comments.map(c => [c.who, c.body]), [['ben@example.com', 'Nice work']]);
    await quiet();
    assert.equal((await thread(notice.id)).length, 1);
    await ben('PATCH', `/messages/${r.body.id}`, { body: 'Great work' });
    assert.equal(p.comments[0].body, 'Great work');
    await ben('DELETE', `/messages/${r.body.id}`);
    assert.equal(p.comments.length, 0);
  });

  await t.test('a reply from someone who cannot comment stays in chat and says so', async () => {
    const r = await cat('POST', `/channels/${ch}/messages`, { body: 'hello?', parentId: notice.id });
    assert.equal(r.status, 200);
    assert.match(r.body.notice, /not added to the Planner card/);
    p.readers.add('ben@example.com');
    assert.match((await ben('POST', `/channels/${ch}/messages`, { body: 'x', parentId: notice.id })).body.notice, /not change it/);
    p.readers.clear();
    assert.equal(p.comments.length, 0);
  });

  await t.test('a comment made in Planner lands in the card’s thread', async () => {
    p.log('comment_added', 'Ann', p.cards[0], { commentId: randomUUID(), excerpt: 'Shipped' });
    await until('threaded comment', async () => (await thread(notice.id)).find(m => m.body.includes('> Shipped')));
    assert.equal((await quiet()).length, 2);
  });

  await t.test('a message becomes a card, once, with a link back', async () => {
    const m = (await ben('POST', `/channels/${ch}/messages`, { body: 'The door is stuck' })).body;
    const bad = await cat('POST', `/planner/channels/${ch}/cards`, { boardId: board, listId: todo, title: 'x', messageId: m.id });
    assert.equal(bad.status, 404);
    const r = await ann('POST', `/planner/channels/${ch}/cards`, { boardId: board, listId: todo, title: 'Fix the door', messageId: m.id });
    assert.equal(r.status, 200);
    const card = p.cards.find(c => c.id === r.body.id);
    assert.match(card.description, new RegExp(`From #launch in Chat: https://chat\\.example\\.com/\\?ws=\\d+&channel=${ch}&msg=${m.id}`));
    assert.equal((await quiet()).length, 3);
    const replies = await thread(m.id);
    assert.equal(replies.length, 1);
    assert.match(replies[0].body, /\*\*ann\*\* created \[LT-2 Fix the door\]/);
    await ben('POST', `/channels/${ch}/messages`, { body: 'private aside', parentId: m.id });
    assert.equal(p.comments.length, 0);
  });

  await t.test('previews are only for people on the board, and outsiders see no links', async () => {
    const r = await ben('GET', `/planner/cards/${p.cards[0].id}`);
    assert.equal(r.body.list, 'To Do');
    assert.equal(r.body.board, 'Launch');
    assert.equal((await cat('GET', `/planner/cards/${p.cards[0].id}`)).status, 404);
    const dan = as('dan');
    await dan('GET', '/me');
    assert.equal((await dan('GET', `/planner/channels/${ch}`)).status, 403);
    assert.equal((await dan('DELETE', `/planner/channels/${ch}/boards/${board}`)).status, 403);
    assert.equal((await dan('POST', `/planner/channels/${ch}/cards`, { boardId: board, listId: todo, title: 'x' })).status, 403);
  });

  await t.test('a burst becomes one line, across pages', async () => {
    const was = (await top()).length;
    for (let i = 0; i < 230; i++) p.log('card_moved', 'Ben', p.cards[0], { from: 'To Do', to: 'Done' });
    const digest = await until('digest', async () => (await top()).find(m => /\*\*\d+ updates\*\*/.test(m.body)));
    const list = await quiet();
    const total = list.slice(was).reduce((n, m) => n + Number(/\*\*(\d+) updates/.exec(m.body)?.[1] || 1), 0);
    assert.ok(digest);
    assert.equal(total, 230);
  });

  await t.test('choosing events, losing access and reconnecting', async () => {
    await ben('PUT', `/planner/channels/${ch}/boards/${board}`, { events: ['due', 'bogus'] });
    const was = (await top()).length;
    p.log('card_moved', 'Ben', p.cards[0], { from: 'a', to: 'b' });
    p.log('due_changed', 'Ben', p.cards[0], { to: '2027-02-01' });
    await until('due', async () => (await top()).find(m => m.body.includes('set the due date')));
    assert.equal((await quiet()).length, was + 1);

    p.members.delete('ann@example.com');
    await until('paused', async () => (await top()).find(m => m.body.includes('can no longer open it')));
    p.log('due_changed', 'Ben', p.cards[0], { to: '2027-03-01' });
    assert.equal((await quiet()).length, was + 2);
    assert.equal((await ben('GET', `/planner/channels/${ch}`)).body.boards[0].paused, true);
    await ben('PUT', `/planner/channels/${ch}/boards/${board}`, { events: ['due'] });
    p.log('due_changed', 'Ben', p.cards[0], { to: null });
    await until('resumed', async () => (await top()).find(m => m.body.includes('removed the due date')));
    assert.ok(!(await top()).some(m => m.body.includes('Mar 1')));

    await ben('POST', `/channels/${ch}/leave`);
    await until('left', async () => (await top()).find(m => m.body.includes('left this channel')));
    await ann('DELETE', `/planner/channels/${ch}/boards/${board}`);
    assert.deepEqual((await ann('GET', `/planner/channels/${ch}`)).body.boards, []);
  });

  assert.equal(p.bad, 0);
});
