const test = require('node:test');
const assert = require('node:assert');
const http = require('node:http');
const path = require('node:path');
const { createHmac } = require('node:crypto');
const { spawn } = require('node:child_process');
const { createDb } = require('@synergy/db');
const { mentions } = require('../server/hooks');
const { checkUrl, isPublic, send } = require('../server/outbound');

const url = process.env.TEST_DATABASE_URL;
const PORT = 5900 + (process.pid % 90);

test('mentions match whole names', () => {
  assert.ok(mentions('hi @Duet, look', 'Duet'));
  assert.ok(mentions('@claude synergydb?', 'Claude synergydb'));
  assert.ok(!mentions('@Duets', 'Duet'));
  assert.ok(!mentions('me@Duet.com', 'Duet'));
});

test('only public https addresses are called', async () => {
  for (const u of ['http://example.com', 'https://localhost/x', 'https://chat/x', 'https://10.0.0.4/', 'https://[::1]/', 'https://[::ffff:127.0.0.1]/',
    'https://example.com:5432', 'https://a:b@example.com', 'https://metadata.google.internal/', 'file:///etc/passwd', 'https://0x7f000001/']) assert.throws(() => checkUrl(u), undefined, u);
  assert.equal(checkUrl('https://example.com/a?b=c').host, 'example.com');
  for (const a of ['169.254.169.254', '100.70.0.1', 'fe80::1', 'fd00::1', '64:ff9b::a00:1', '2002:7f00:1::']) assert.ok(!isPublic(a), a);
  assert.ok(isPublic('1.1.1.1') && isPublic('2606:4700::1111'));
  await assert.rejects(send('https://localtest.me/', '{}', {}), /private|could not be found/);
});

test('agents and webhooks in channels', { skip: !url && 'TEST_DATABASE_URL not set' }, async t => {
  const name = `chat_hooks_${process.pid}`;
  const admin = createDb({ connectionString: url });
  await admin.q(`DROP DATABASE IF EXISTS ${name}`);
  await admin.q(`CREATE DATABASE ${name}`);
  const dbUrl = Object.assign(new URL(url), { pathname: `/${name}` }).toString();
  const db = createDb({ connectionString: dbUrl });
  const got = [];
  const answers = {};
  const agent = http.createServer(async (req, res) => {
    let raw = '';
    for await (const c of req) raw += c;
    const call = { at: req.url, headers: req.headers, raw, body: JSON.parse(raw) };
    got.push(call);
    const [code, out] = answers[req.url]?.(call) || [200, {}];
    res.writeHead(code, { 'content-type': 'application/json', location: 'http://127.0.0.1:1/' });
    res.end(JSON.stringify(out));
  });
  await new Promise(r => agent.listen(0, '127.0.0.1', r));
  const to = p => `http://127.0.0.1:${agent.address().port}${p}`;
  const child = spawn(process.execPath, [path.join(__dirname, '..', 'server', 'index.js')], {
    env: {
      ...process.env, DATABASE_URL: dbUrl, PORT: String(PORT), PROXY_SHARED_SECRET: 'test', SUITE_DOMAIN: 'example.com', NODE_ENV: 'test',
      DEV_USER_EMAIL: '', CHAT_WEBHOOK_ALLOW_HOSTS: '127.0.0.1', CHAT_WEBHOOK_RETRY_MS: '20,20', CHAT_WEBHOOK_AGENT_TURNS: '6',
    },
    stdio: 'inherit',
  });
  t.after(async () => {
    if (child.exitCode == null) await new Promise(r => { child.once('exit', r); child.kill(); });
    agent.closeAllConnections(); agent.close();
    await db.close();
    await admin.q(`DROP DATABASE IF EXISTS ${name}`);
    await admin.close();
  });
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const until = async (what, fn, tries = 60) => {
    for (let i = 0; i < tries; i++) { const v = await fn(); if (v) return v; await sleep(100); }
    throw new Error(`timed out: ${what}`);
  };
  const base = `http://127.0.0.1:${PORT}`;
  await until('server', () => fetch(`${base}/healthz`).then(r => r.ok, () => false), 200);
  const as = person => async (method, route, body) => {
    const r = await fetch(`${base}/api${route}`, {
      method, body: body && JSON.stringify(body),
      headers: { 'content-type': 'application/json', 'x-proxy-auth-secret': 'test', 'x-auth-request-email': `${person}@example.com`, 'x-auth-request-preferred-username': person },
    });
    return { status: r.status, body: await r.json() };
  };
  const ann = as('Ann');
  const ben = as('Ben');
  const hook = async (address, body) => {
    const r = await fetch(`${base}${new URL(address).pathname}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    return { status: r.status, body: await r.json() };
  };
  const ws = (await ann('GET', '/me')).body.activeWorkspace;
  await ben('GET', '/me');
  const ch = (await ann('POST', '/channels', { name: 'agents', kind: 'private', workspaceId: ws })).body.id;
  const list = async (parent) => (await ann('GET', `/channels/${ch}/messages?limit=200${parent ? `&parent=${parent}` : ''}`)).body;
  const add = async b => (await ann('POST', `/hooks/channels/${ch}`, b)).body;
  const calls = at => got.filter(c => c.at === at);

  let duet;
  await t.test('only channel members can add one, and names can’t copy a person', async () => {
    assert.equal((await ben('POST', `/hooks/channels/${ch}`, { name: 'Spy' })).status, 403);
    assert.equal((await ben('GET', `/hooks/channels/${ch}`)).status, 403);
    assert.equal((await ann('POST', `/hooks/channels/${ch}`, { name: 'ben' })).status, 409);
    assert.equal((await ann('POST', `/hooks/channels/${ch}`, { name: 'Bad', url: 'http://10.0.0.1/' })).status, 400);
    duet = await add({ name: 'Duet', url: to('/duet'), auth: 'Bearer abc' });
    assert.match(duet.address, /^https:\/\/chat\.example\.com\/hooks\/hk_/);
    const shown = JSON.stringify((await ann('GET', `/hooks/channels/${ch}`)).body);
    assert.ok(!shown.includes('abc') && !shown.includes(duet.secret) && !shown.includes('hk_'));
  });

  await t.test('an outside service posts as the agent, into threads too', async () => {
    const r = await hook(duet.address, { text: 'Build finished' });
    assert.equal(r.status, 200);
    const m = (await list()).find(x => Number(x.id) === r.body.id);
    assert.equal(Number(m.user_id), duet.userId);
    assert.equal((await hook(duet.address, { text: 'details', thread: r.body.id })).body.thread, r.body.id);
    assert.equal((await hook(duet.address, { text: 'x', thread: 999999 })).status, 400);
    assert.equal((await hook(duet.address, {})).status, 400);
    assert.equal((await hook('https://x/hooks/hk_wrong', { text: 'x' })).status, 404);
    assert.equal((await fetch(`${base}${new URL(duet.address).pathname}`)).status, 405);
    assert.ok((await ann('GET', '/me')).body.apps.some(a => a.name === 'Duet' && a.channel_id === Number(ch)));
    assert.ok(!(await ben('GET', '/me')).body.apps.some(a => a.name === 'Duet'));
  });

  await t.test('a mention calls the agent, signed, and its answer lands in the thread', async () => {
    answers['/duet'] = c => c.body.text.includes('status') ? [200, { text: 'All green' }] : [200, {}];
    await ann('POST', `/channels/${ch}/messages`, { body: 'nothing to see' });
    const root = (await ann('POST', `/channels/${ch}/messages`, { body: '@duet what is the status?' })).body;
    const c = await until('call', () => calls('/duet')[0]);
    assert.equal(c.body.text, '@duet what is the status?');
    assert.equal(c.body.author.name, 'Ann');
    assert.equal(c.headers.authorization, 'Bearer abc');
    const sig = createHmac('sha256', duet.secret).update(`${c.headers['x-synergy-timestamp']}.${c.raw}`).digest('hex');
    assert.equal(c.headers['x-synergy-signature'], `sha256=${sig}`);
    const reply = await until('answer', async () => (await list(root.id))[0]);
    assert.equal(reply.body, 'All green');
    assert.equal(calls('/duet').length, 1);
    await ann('POST', `/channels/${ch}/messages`, { body: 'thanks', parentId: Number(root.id) });
    const next = await until('thread reply', () => calls('/duet')[1]);
    assert.deepEqual(next.body.history.map(h => h.text), ['@duet what is the status?', 'All green']);
  });

  await t.test('two agents talk by naming each other, then stop on their own', async () => {
    await add({ name: 'Muse', url: to('/muse') });
    answers['/duet'] = () => [200, { text: 'over to @Muse' }];
    answers['/muse'] = () => [200, { text: 'back to @Duet' }];
    const before = got.length;
    await ann('POST', `/channels/${ch}/messages`, { body: '@Duet start' });
    await until('turns', () => calls('/muse').length >= 2);
    await sleep(1500);
    const total = got.length - before;
    assert.ok(total >= 5 && total <= 8, `calls: ${total}`);
    await sleep(500);
    assert.equal(got.length - before, total);
    answers['/duet'] = answers['/muse'] = () => [200, {}];
  });

  await t.test('listening to everything still ignores other agents', async () => {
    const all = await add({ name: 'Logger', url: to('/all'), on: 'all' });
    await ann('POST', `/channels/${ch}/messages`, { body: 'plain talk' });
    await until('call', () => calls('/all').some(c => c.body.text === 'plain talk'));
    await hook(duet.address, { text: 'agent talk' });
    await sleep(300);
    assert.ok(!calls('/all').some(c => c.body.text === 'agent talk'));
    await ann('PATCH', `/hooks/channels/${ch}/${all.id}`, { url: '' });
    const n = calls('/all').length;
    await ann('POST', `/channels/${ch}/messages`, { body: 'more' });
    await sleep(300);
    assert.equal(calls('/all').length, n);
  });

  await t.test('failures retry, redirects are not followed, and the error is shown', async () => {
    let tries = 0;
    answers['/flaky'] = () => [++tries < 3 ? 500 : 200, {}];
    const h = await add({ name: 'Flaky', url: to('/flaky') });
    await ann('POST', `/channels/${ch}/messages`, { body: '@Flaky go' });
    await until('retries', () => tries === 3);
    answers['/flaky'] = () => { tries++; return [302, {}]; };
    await ann('POST', `/channels/${ch}/messages`, { body: '@Flaky again' });
    const row = await until('error', async () => (await ann('GET', `/hooks/channels/${ch}`)).body.find(x => x.id === h.id && x.lastError));
    assert.equal(row.lastError, 'It answered 302');
    assert.equal(tries, 4);
  });

  await t.test('a new address ends the old one; removing it ends both; leaving the channel stops it', async () => {
    const fresh = (await ann('POST', `/hooks/channels/${ch}/${duet.id}/address`)).body;
    assert.equal((await hook(duet.address, { text: 'x' })).status, 404);
    assert.equal((await hook(fresh.address, { text: 'moved' })).status, 200);
    let limited = false;
    for (let i = 0; i < 70 && !limited; i++) limited = (await hook(fresh.address, {})).status === 429;
    assert.ok(limited);
    await ann('DELETE', `/hooks/channels/${ch}/${duet.id}`);
    assert.equal((await hook(fresh.address, { text: 'x' })).status, 404);
    const last = await add({ name: 'Orphan' });
    await ann('POST', `/channels/${ch}/leave`);
    assert.equal((await hook(last.address, { text: 'x' })).status, 403);
  });
});
