const test = require('node:test');
const assert = require('node:assert');
const http = require('node:http');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { spawn } = require('node:child_process');
const { createDb } = require('@synergy/db');
const ready = require('../server/template-list');

const ID = '0b5e2d2c-1111-4222-8333-444455556666';

test('the ready-made templates are complete', () => {
  assert.equal(new Set(ready.map(t => t.id)).size, ready.length);
  for (const t of ready) {
    assert.ok(t.name && t.about && t.icon && t.topic && t.canvas.includes('{{channel}}'), t.id);
    assert.ok(Number.isNaN(Number(t.id)), t.id);
    for (const c of t.board?.cards || []) assert.ok(t.board.lists[c.list], `${t.id}: ${c.title}`);
  }
});

const url = process.env.TEST_DATABASE_URL;
const PORT = 6400 + (process.pid % 90);
const KEY = ['AKIA', 'Z7Q4M2X9', 'K3P8W5T1'].join('');

test('channel templates', { skip: !url && 'TEST_DATABASE_URL not set' }, async t => {
  const name = `chat_templates_${process.pid}`;
  const admin = createDb({ connectionString: url });
  await admin.q(`DROP DATABASE IF EXISTS ${name}`);
  await admin.q(`CREATE DATABASE ${name}`);
  const dbUrl = Object.assign(new URL(url), { pathname: `/${name}` }).toString();
  const boards = new Map(), edits = [];
  let canvasDown = false, boardsDown = false, listsDown = false, text = '';
  const planner = (req, p, body) => {
    const who = req.headers['x-auth-request-email'];
    const lists = [...boards.values()].flatMap(b => b.lists);
    let m;
    if (p === '/api/boards' && req.method === 'GET') return [...boards.values()].filter(b => b.owner === who);
    if (p === '/api/boards') {
      const b = { id: randomUUID(), title: body.title, owner: who, cards: [], lists: ['To Do', 'Doing', 'Done'].map(title => ({ id: randomUUID(), title })) };
      boards.set(b.id, b);
      return b;
    }
    if (/\/activity$/.test(p)) return [];
    if ((m = p.match(/^\/api\/boards\/([^/]+)$/))) return boards.get(m[1]);
    if (listsDown) return null;
    if (p === '/api/lists') { const l = { id: randomUUID(), title: body.title, statusCategory: body.statusCategory }; boards.get(body.boardId).lists.push(l); return l; }
    if ((m = p.match(/^\/api\/lists\/(.+)$/))) return Object.assign(lists.find(l => l.id === m[1]), body);
    if (p === '/api/cards') { const b = [...boards.values()].find(x => x.lists.some(l => l.id === body.listId)); b.cards.push({ title: body.title, list: b.lists.find(l => l.id === body.listId).title }); return body; }
    return null;
  };
  const suite = http.createServer(async (req, res) => {
    let raw = '';
    for await (const c of req) raw += c;
    const body = raw ? JSON.parse(raw) : null;
    const p = new URL(req.url, 'http://x').pathname;
    res.setHeader('content-type', 'application/json');
    if (p.startsWith('/planner')) {
      const out = boardsDown ? null : planner(req, p.slice(8), body);
      if (!out) res.statusCode = 500;
      return res.end(JSON.stringify(out || {}));
    }
    if (p.startsWith('/api/svc/canvases')) {
      if (canvasDown) { res.statusCode = 500; return res.end('{}'); }
      return res.end(JSON.stringify({ id: ID, url: `https://loop.example.com/canvas/${ID}`, created: true }));
    }
    if (p === `/svc/pages/${ID}/content`) {
      if (body) edits.push({ as: req.headers['x-auth-request-email'], body });
      return res.end(JSON.stringify({ title: 'Canvas', markdown: text }));
    }
    if (p === '/desk/api/me') return res.end('{"role":"admin","scope":"all"}');
    if (p.startsWith('/desk')) return res.end('{"tickets":[]}');
    res.end(JSON.stringify({
      holds: [], retention: [], updatedAt: '',
      dlp: { internalDomains: ['example.com'], types: [], rules: [{ id: 'keys', name: 'keys', enabled: true, mode: 'enforce', apps: [], labels: [], scope: 'anyone', types: [{ type: 'credentials', min: 1 }], action: 'block', tip: 'No secrets here.' }] },
    }));
  });
  await new Promise(r => suite.listen(0, '127.0.0.1', r));
  const at = `http://127.0.0.1:${suite.address().port}`;
  const chat = spawn(process.execPath, [path.join(__dirname, '..', 'server', 'index.js')], {
    env: { ...process.env, PORT: String(PORT), DATABASE_URL: dbUrl, DEV_USER_EMAIL: 'ann@example.com', NODE_ENV: 'test', PROXY_SHARED_SECRET: '', COMPLIANCE_TOKEN: 'test', ADMIN_INTERNAL_URL: at, LOOP_INTERNAL_URL: at, LOOP_COLLAB_INTERNAL_URL: at, PLANNER_INTERNAL_URL: `${at}/planner`, DESK_INTERNAL_URL: `${at}/desk` },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let log = '';
  chat.stdout.on('data', d => { log += d; }); chat.stderr.on('data', d => { log += d; });
  const sql = createDb({ connectionString: dbUrl });
  t.after(async () => {
    if (chat.exitCode === null) await new Promise(r => { chat.once('exit', r); chat.kill(); });
    suite.close();
    await sql.close();
    await admin.q(`DROP DATABASE IF EXISTS ${name}`).catch(() => {});
    await admin.close();
  });
  for (let i = 0; i < 300 && !log.includes('listening'); i++) await new Promise(r => setTimeout(r, 100));
  assert.match(log, /listening/, log);

  const raw = async (who, method, p, body) => {
    const r = await fetch(`http://127.0.0.1:${PORT}${p}`, { method, headers: { 'content-type': 'application/json', ...(who ? { 'x-dev-user': who } : {}) }, body: body ? JSON.stringify(body) : undefined });
    return { status: r.status, ...await r.json().catch(() => ({})) };
  };
  const as = who => (method, p, body) => raw(`${who}@example.com`, method, `/api${p}`, body);
  const ann = as('ann'), bob = as('bob'), eve = as('eve');
  const bobId = (await bob('GET', '/me')).me.id;
  await eve('GET', '/me');
  const ws = (await ann('GET', '/me')).activeWorkspace;
  const general = (await ann('GET', '/me')).channels.find(c => c.name === 'general');
  const eveId = (await eve('GET', '/me')).me.id;
  const make = (who, b) => who('POST', '/channels', { workspaceId: ws, kind: 'public', ...b });
  const only = async id => (await sql.q('SELECT user_id FROM channel_members WHERE channel_id = $1', [id])).rows.map(r => Number(r.user_id)).sort((a, b) => a - b);

  await t.test('an empty channel is made as before', async () => {
    const ch = await make(ann, { name: 'plain' });
    assert.equal(ch.status, 200);
    assert.ok(!('setup' in ch));
    assert.deepEqual([boards.size, edits.length], [0, 0]);
  });

  await t.test('a ready-made template fills the channel in', async () => {
    const all = (await ann('GET', `/templates?ws=${ws}`)).templates;
    assert.deepEqual(all.map(x => x.id), ready.map(x => x.id));
    assert.ok(all.every(x => x.builtIn && !x.mine));
    const ch = await make(ann, { name: 'acme-site', kind: 'private', template: 'client', memberIds: [bobId, bobId, 999999] });
    assert.deepEqual(ch.setup, { made: ['Canvas', 'Planner board'], problems: [] });
    assert.deepEqual(await only(ch.id), [Number((await ann('GET', '/me')).me.id), Number(bobId)].sort((a, b) => a - b));
    assert.equal(edits.at(-1).as, 'ann@example.com');
    assert.match(edits.at(-1).body.add, /^# #acme-site\n/);
    assert.doesNotMatch(edits.at(-1).body.add, /\{\{/);
    const b = [...boards.values()].at(-1);
    assert.equal(b.title, 'Acme site');
    assert.deepEqual(b.lists.map(l => [l.title, l.statusCategory]), [['To do', 'todo'], ['In progress', 'in_progress'], ['With the client', 'in_progress'], ['Done', 'done']]);
    assert.deepEqual(b.cards.map(c => c.list), ['To do', 'To do', 'To do']);
    assert.deepEqual((await sql.q('SELECT board_id FROM planner_links WHERE channel_id = $1', [ch.id])).rows.map(r => String(r.board_id)), [b.id]);
  });

  await t.test('only the chosen parts are made', async () => {
    const n = [boards.size, edits.length];
    const ch = await make(ann, { name: 'quiet', template: 'launch', parts: [] });
    assert.deepEqual(ch.setup, { made: [], problems: [] });
    assert.deepEqual([boards.size, edits.length], n);
    const sup = await make(ann, { name: 'help', template: 'support', parts: ['apps'] });
    assert.deepEqual(sup.setup, { made: ['Desk'], problems: [] });
    assert.equal((await sql.q('SELECT app FROM app_links WHERE channel_id = $1', [sup.id])).rows[0].app, 'desk');
  });

  await t.test('a part that fails is named, and the channel is kept', async () => {
    canvasDown = true; boardsDown = true;
    const ch = await make(ann, { name: 'rough', template: 'client' });
    canvasDown = false; boardsDown = false;
    assert.equal(ch.status, 200);
    assert.deepEqual(ch.setup.problems.map(p => p.part), ['Canvas', 'Planner board']);
    assert.ok(ch.setup.problems.every(p => p.message));
    assert.deepEqual(ch.setup.made, []);
    listsDown = true;
    const half = await make(ann, { name: 'half', template: 'client', parts: ['board'] });
    listsDown = false;
    assert.match(half.setup.problems[0].message, /The board was made, but/);
    assert.equal((await sql.q('SELECT count(*)::int AS n FROM planner_links WHERE channel_id = $1', [half.id])).rows[0].n, 1);
  });

  await t.test('a missing template or a name in use makes nothing', async () => {
    const n = boards.size;
    assert.equal((await make(ann, { name: 'nope', template: 'made-up' })).status, 404);
    assert.equal((await ann('GET', '/me')).channels.some(c => c.name === 'nope'), false);
    assert.equal((await make(ann, { name: 'plain', template: 'client' })).status, 409);
    assert.equal(boards.size, n);
  });

  let saved;
  await t.test('a workspace saves its own, and only the maker changes it', async () => {
    const body = { workspaceId: ws, name: ' Hiring ', about: 'Fill a role', topic: 'One role', private: true, canvas: '# {{channel}}\r\nBy {{owner}}', people: [bobId, 999999], board: { lists: ['New', { title: 'Talking', status: 'done' }, ''], cards: [{ title: 'Ask {{owner}}', list: 1 }, { title: 'x', list: 9 }] }, apps: [{ app: 'desk' }, { app: 'github' }, { app: '__proto__' }] };
    saved = await ann('POST', '/templates', body);
    assert.equal(saved.status, 200);
    assert.deepEqual([saved.name, saved.canvas, saved.people, saved.mine, saved.author != null], ['Hiring', '# {{channel}}\nBy {{owner}}', [Number(bobId)], true, true]);
    assert.deepEqual(saved.board, { lists: [{ title: 'New' }, { title: 'Talking', status: 'done' }], cards: [{ title: 'Ask {{owner}}', list: 1 }] });
    assert.deepEqual(saved.apps.map(a => a.app), ['desk']);
    const seen = (await bob('GET', `/templates?ws=${ws}`)).templates.find(x => x.id === saved.id);
    assert.equal(seen.mine, false);
    assert.equal((await bob('PUT', `/templates/${saved.id}`, body)).status, 403);
    assert.equal((await bob('DELETE', `/templates/${saved.id}`)).status, 403);
    assert.equal((await ann('PUT', `/templates/${saved.id}`, { ...body, name: 'Hiring 2' })).name, 'Hiring 2');
    assert.equal((await ann('POST', '/templates', { ...body, name: 'x' })).status, 400);
    assert.equal((await ann('POST', '/templates', { ...body, canvas: 'x'.repeat(20001) })).status, 400);
    const ch = await make(bob, { name: 'nurse', template: saved.id, parts: ['canvas', 'board'] });
    assert.deepEqual(ch.setup.problems, []);
    assert.equal(edits.at(-1).as, 'bob@example.com');
    assert.match(edits.at(-1).body.add, /^# #nurse\nBy /);
    const b = [...boards.values()].at(-1);
    assert.equal(b.owner, 'bob@example.com');
    assert.deepEqual(b.lists.map(l => [l.title, !!l.isArchived]), [['New', false], ['Talking', false], ['Done', true]]);
    assert.doesNotMatch(b.cards[0].title, /\{\{/);
  });

  await t.test('another workspace cannot see or use it', async () => {
    const other = await eve('POST', '/workspaces', { name: 'Elsewhere' });
    assert.equal((await ann('GET', `/templates?ws=${other.id}`)).status, 403);
    assert.equal((await ann('POST', '/templates', { workspaceId: other.id, name: 'Sneaky' })).status, 403);
    assert.equal((await eve('POST', '/channels', { name: 'theirs', workspaceId: other.id, template: saved.id })).status, 404);
    assert.equal((await eve('GET', `/templates?ws=${other.id}`)).templates.some(x => x.id === saved.id), false);
    const ch = await eve('POST', '/channels', { name: 'mine', workspaceId: other.id, template: 'team', parts: [], memberIds: [bobId] });
    assert.deepEqual(await only(ch.id), [Number(eveId)]);
  });

  await t.test('organization rules apply to saving', async () => {
    const r = await ann('POST', '/templates', { workspaceId: ws, name: 'Leaky', canvas: `key ${KEY}` });
    assert.equal(r.status, 422);
    assert.equal(r.dlp.action, 'block');
    assert.equal((await ann('POST', '/templates', { workspaceId: ws, name: 'Leaky', board: { lists: [KEY] } })).status, 422);
    assert.equal((await sql.q("SELECT count(*)::int AS n FROM channel_templates WHERE name = 'Leaky'")).rows[0].n, 0);
  });

  await t.test('a channel becomes a template without its messages, ticks or mentions', async () => {
    const ch = (await ann('GET', '/me')).channels.find(c => c.name === 'acme-site');
    const bobName = (await bob('GET', '/me')).me.name;
    text = `# #acme-site, not #acme-site-2\n- [x] done thing\n- [ ] open thing\nAsk @${bobName}`;
    assert.equal((await eve('GET', `/channels/${ch.id}/template`)).status, 403);
    const d = await ann('GET', `/channels/${ch.id}/template`);
    assert.deepEqual([d.status, d.name, d.private, d.people, d.missed], [200, 'Acme site', true, [Number(bobId)], []]);
    assert.equal(d.canvas, `# {{channel}}, not #acme-site-2\n- [ ] done thing\n- [ ] open thing\nAsk ${bobName}`);
    assert.deepEqual(d.board.lists.map(l => l.title), ['To do', 'In progress', 'With the client', 'Done']);
    assert.deepEqual(d.board.cards, []);
    const plain = await ann('GET', `/channels/${general.id}/template`);
    assert.deepEqual([plain.canvas, plain.board], ['', null]);
  });

  await t.test('deleting it leaves its channels alone', async () => {
    assert.equal((await ann('DELETE', `/templates/${saved.id}`)).status, 200);
    assert.equal((await ann('DELETE', `/templates/${saved.id}`)).status, 404);
    assert.equal((await bob('GET', '/me')).channels.some(c => c.name === 'nurse'), true);
  });
});
