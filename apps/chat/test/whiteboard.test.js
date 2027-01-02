const test = require('node:test');
const assert = require('node:assert');
const http = require('node:http');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { createDb } = require('@synergy/db');
const { channelBoard, whiteboardUrl, boardTitle, drawing, words, byAgents } = require('../server/whiteboard');

test('asks Whiteboard for the channel board as the suite server', async () => {
  let call;
  const fakeFetch = async (url, init) => {
    call = { url, init };
    return new Response(JSON.stringify({ id: 'b1', url: 'https://whiteboard.example.com/b/b1', created: true }));
  };
  const out = await channelBoard({ id: 7, kind: 'public', name: 'design' }, 'a@x.com', ['a@x.com', 'b@x.com'],
    { env: { NODE_ENV: 'production', PROXY_SHARED_SECRET: 's' }, fetch: fakeFetch });
  assert.deepStrictEqual(out, { id: 'b1', url: 'https://whiteboard.example.com/b/b1', created: true });
  assert.strictEqual(call.url, 'http://whiteboard:3750/api/svc/boards');
  assert.strictEqual(call.init.headers['x-proxy-auth-secret'], 's');
  assert.deepStrictEqual(JSON.parse(call.init.body), { source: 'chat:7', title: '#design whiteboard', owner: 'a@x.com', people: ['a@x.com', 'b@x.com'] });
});

test('says why when Whiteboard refuses or is down', async () => {
  await assert.rejects(channelBoard({ id: 1, kind: 'dm' }, 'a@x.com', [], { env: {}, fetch: async () => new Response('{"error":"Bad source"}', { status: 400 }) }), /Bad source/);
  await assert.rejects(channelBoard({ id: 1, kind: 'dm' }, 'a@x.com', [], { env: {}, fetch: async () => { throw new TypeError('fetch failed'); } }), /Could not reach/);
  assert.strictEqual(boardTitle({ kind: 'dm' }), 'Chat whiteboard');
  assert.strictEqual(whiteboardUrl({ WHITEBOARD_INTERNAL_URL: 'http://wb:9/' }), 'http://wb:9');
});

test('draws as the agent, with a name that fits in a header', async () => {
  let call;
  const reply = (status, body) => async (url, init) => { call = { url, init }; return new Response(JSON.stringify(body), { status }); };
  const opts = f => ({ env: { NODE_ENV: 'production', PROXY_SHARED_SECRET: 's' }, fetch: f });
  await drawing({ id: 'b1' }, { email: 'a@agents.invalid', name: 'Zoë 🤖' }, { title: 'x' }, opts(reply(200, { added: 1 })));
  assert.equal(call.url, 'http://whiteboard-collab:3751/svc/boards/b1/drawing');
  assert.equal(call.init.method, 'POST');
  assert.equal(call.init.headers['x-auth-request-preferred-username'], 'Zoe');
  await drawing({ id: 'b1' }, { email: 'a@agents.invalid', name: '机器' }, null, opts(reply(200, {})));
  assert.equal(call.init.method, 'GET');
  assert.equal(call.init.headers['x-auth-request-preferred-username'], 'Agent');
  await assert.rejects(drawing({ id: 'b1' }, { email: 'a@x.com' }, {}, opts(reply(403, { error: 'You can only view this board' }))), { status: 403, message: 'You can only view this board' });
  await assert.rejects(drawing({ id: 'b1' }, { email: 'a@x.com' }, {}, opts(reply(500, { error: 'boom' }))), { status: 502 });
  assert.deepEqual(words({ title: 'a', items: [{ id: 'b', text: 'c', x: 4 }], people: true }), ['a', 'b', 'c']);
  assert.deepEqual(byAgents({ areas: [1], people: [2], links: [{ area: null }, { area: 'm' }], others: [] }), { areas: [1], people: [], links: [{ area: 'm' }], others: [] });
});

const url = process.env.TEST_DATABASE_URL;
const PORT = 6100 + (process.pid % 90);
const KEY = ['AKIA', 'Z7Q4M2X9', 'K3P8W5T1'].join('');

test('agents use their channel’s whiteboard', { skip: !url && 'TEST_DATABASE_URL not set' }, async t => {
  const name = `chat_board_${process.pid}`;
  const admin = createDb({ connectionString: url });
  await admin.q(`DROP DATABASE IF EXISTS ${name}`);
  await admin.q(`CREATE DATABASE ${name}`);
  const dbUrl = Object.assign(new URL(url), { pathname: `/${name}` }).toString();
  const calls = [];
  const boards = new Map();
  const view = { areas: [{ area: 'main', title: null, items: [{ id: 'a', type: 'note', text: 'from an agent', by: 'Duet' }] }], people: [{ id: 'p', type: 'box', text: 'from a person', by: 'a person' }], links: [], others: [] };
  const incidents = [];
  const suite = http.createServer(async (req, res) => {
    let raw = '';
    for await (const c of req) raw += c;
    const body = raw ? JSON.parse(raw) : null;
    res.setHeader('content-type', 'application/json');
    if (req.url === '/api/svc/boards') {
      const created = !boards.has(body.source);
      if (created) boards.set(body.source, body);
      calls.push({ kind: 'board', body });
      return res.end(JSON.stringify({ id: 'b1', url: 'https://whiteboard.example.com/b/b1', created }));
    }
    if (req.url === '/svc/boards/b1/drawing') {
      calls.push({ kind: req.method, as: req.headers['x-auth-request-email'], name: req.headers['x-auth-request-preferred-username'], body });
      return res.end(JSON.stringify(body ? { area: 'main', added: 1, updated: 0, linked: 0, removed: 0, view } : view));
    }
    if (req.url === '/api/svc/dlp/incidents') { incidents.push(body); return res.end('{}'); }
    res.end(JSON.stringify({
      holds: [], retention: [], updatedAt: '',
      dlp: { internalDomains: ['example.com'], types: [], rules: [{ id: 'keys', name: 'keys', enabled: true, mode: 'enforce', apps: [], labels: [], scope: 'anyone', types: [{ type: 'credentials', min: 1 }], action: 'block', tip: 'No secrets here.' }] },
    }));
  });
  await new Promise(r => suite.listen(0, '127.0.0.1', r));
  const at = `http://127.0.0.1:${suite.address().port}`;
  const child = spawn(process.execPath, [path.join(__dirname, '..', 'server', 'index.js')], {
    env: {
      ...process.env, DATABASE_URL: dbUrl, PORT: String(PORT), PROXY_SHARED_SECRET: 'test', SUITE_DOMAIN: 'example.com', NODE_ENV: 'test', DEV_USER_EMAIL: '',
      COMPLIANCE_TOKEN: 'test', ADMIN_INTERNAL_URL: at, WHITEBOARD_INTERNAL_URL: at, WHITEBOARD_COLLAB_INTERNAL_URL: at,
    },
    stdio: 'inherit',
  });
  t.after(async () => {
    if (child.exitCode == null) await new Promise(r => { child.once('exit', r); child.kill(); });
    suite.closeAllConnections(); suite.close();
    await admin.q(`DROP DATABASE IF EXISTS ${name}`);
    await admin.close();
  });
  const base = `http://127.0.0.1:${PORT}`;
  for (let i = 0; !await fetch(`${base}/healthz`).then(r => r.ok, () => false); i++) {
    if (i > 100) throw new Error('server did not start');
    await new Promise(r => setTimeout(r, 200));
  }
  const send = async (method, route, body, headers = {}) => {
    const r = await fetch(`${base}${route}`, { method, body: body && JSON.stringify(body), headers: { 'content-type': 'application/json', ...headers } });
    return { status: r.status, body: await r.json() };
  };
  const as = (email, who) => (method, route, body) => send(method, `/api${route}`, body, {
    'x-proxy-auth-secret': 'test', 'x-auth-request-email': email, 'x-auth-request-preferred-username': who });
  const ann = as('ann@example.com', 'Ann');
  const ben = as('ben@example.com', 'Ben');
  const claude = as('claude@agents.invalid', 'Claude');
  const ws = (await ann('GET', '/me')).body.activeWorkspace;
  await ben('GET', '/me');
  const claudeId = (await claude('GET', '/me')).body.me.id;
  const ch = (await ann('POST', '/channels', { name: 'plans', kind: 'private', workspaceId: ws })).body.id;
  await ann('POST', `/channels/${ch}/invite`, { userId: claudeId });
  const board = `/channels/${ch}/whiteboard/drawing`;
  const add = async b => {
    const r = await ann('POST', `/hooks/channels/${ch}`, b);
    return { ...r.body, path: `${new URL(r.body.address).pathname}/whiteboard` };
  };
  const last = () => calls[calls.length - 1];
  const drawn = () => calls.filter(c => c.kind === 'POST').length;

  await t.test('a signed-in agent draws under its own name, on a board a person owns', async () => {
    const r = await claude('POST', board, { items: [{ id: 'a', text: 'Plan' }] });
    assert.equal(r.status, 200);
    assert.equal(r.body.url, 'https://whiteboard.example.com/b/b1');
    assert.deepEqual({ as: last().as, name: last().name }, { as: 'claude@agents.invalid', name: 'Claude' });
    assert.equal(boards.get(`chat:${ch}`).owner, 'ann@example.com');
    const started = (await ann('GET', `/channels/${ch}/messages`)).body.filter(m => /Started a whiteboard/.test(m.body));
    assert.equal(started.length, 1);
    assert.equal(Number(started[0].user_id), Number(claudeId));
    assert.equal((await claude('GET', board)).body.people[0].text, 'from a person');
  });

  await t.test('people outside the channel can’t read, draw or check', async () => {
    const before = calls.length;
    for (const [m, r] of [['GET', board], ['POST', board], ['POST', `/channels/${ch}/whiteboard`], ['POST', `/channels/${ch}/whiteboard/check`]]) {
      assert.equal((await ben(m, r, m === 'POST' ? { title: 'x' } : undefined)).status, 403, r);
    }
    assert.equal(calls.length, before);
  });

  await t.test('a webhook agent draws, and sees what people drew only if Chat sends it messages', async () => {
    const quiet = await add({ name: 'Quiet' });
    const duet = await add({ name: 'Duet', url: 'https://duet.example.com/hook' });
    const r = await send('POST', quiet.path, { title: 'Map' });
    assert.equal(r.status, 200);
    assert.equal(last().name, 'Quiet');
    assert.match(last().as, /^hook-.*@apps\.invalid$/);
    assert.ok(calls.filter(c => c.kind === 'board').pop().body.people.includes(last().as));
    assert.deepEqual(r.body.view.people, []);
    assert.equal(r.body.view.areas[0].items[0].text, 'from an agent');
    assert.deepEqual((await send('GET', quiet.path)).body.people, []);
    assert.equal((await send('GET', duet.path)).body.people[0].text, 'from a person');
    const before = drawn();
    assert.equal((await send('POST', quiet.path, { title: 'x', people: true })).status, 403);
    assert.equal(drawn(), before);
    assert.equal((await send('GET', '/hooks/hk_wrong/whiteboard')).status, 404);
  });

  await t.test('the organization’s rules apply to what is drawn and what leaves', async () => {
    const before = drawn();
    const duet = await add({ name: 'Muse', url: 'https://muse.example.com/hook' });
    const secret = { items: [{ id: 'k', text: `key ${KEY}` }] };
    assert.equal((await claude('POST', board, secret)).status, 422);
    assert.equal((await claude('POST', `/channels/${ch}/whiteboard/check`, secret)).status, 422);
    assert.equal((await send('POST', duet.path, secret)).status, 422);
    assert.equal(drawn(), before);
    assert.deepEqual((await claude('POST', `/channels/${ch}/whiteboard/check`, { title: 'fine' })).body, { ok: true });
    for (let i = 0; i < 40 && !incidents.length; i++) await new Promise(r => setTimeout(r, 50));
    assert.equal(incidents[0].title, 'Whiteboard drawing in #plans');
    view.people[0].text = `key ${KEY}`;
    assert.equal((await send('GET', duet.path)).status, 422);
    const out = await send('POST', duet.path, { title: 'ok' });
    assert.equal(out.status, 200);
    assert.ok(!('view' in out.body));
  });

  await t.test('an archived channel’s board stays as it was', async () => {
    const hook = await add({ name: 'Late' });
    assert.equal((await ann('POST', `/channels/${ch}/archive`)).status, 200);
    const before = calls.length;
    assert.equal((await claude('POST', board, { title: 'x' })).status, 409);
    assert.equal((await send('POST', hook.path, { title: 'x' })).status, 409);
    assert.equal(calls.length, before);
  });
});
