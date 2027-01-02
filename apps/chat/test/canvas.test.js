const test = require('node:test');
const assert = require('node:assert');
const http = require('node:http');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { spawn } = require('node:child_process');
const { createDb } = require('@synergy/db');

const ID = '0b5e2d2c-1111-4222-8333-444455556666';
const MARK = '1b5e2d2c-1111-4222-8333-444455556666';

test('only an open canvas can ask for a comment or a thread', async () => {
  const { canvasRequest, placeOf, inAppReducer: step, closed } = await import(pathToFileURL(path.join(__dirname, '../web/src/inapp.js')));
  const loc = new URL('https://chat.example.com/');
  const origin = 'https://loop.example.com', win = {}, frames = [null, { contentWindow: win }];
  const data = { type: 'synergy-loop:comment', channelId: '7', canvasId: ID, id: MARK, quote: ' two\n words ' };
  assert.deepStrictEqual(canvasRequest({ origin, source: win, data }, frames, loc), { type: 'comment', channelId: 7, id: MARK, quote: 'two words', url: `${origin}/canvas/${ID}?comment=${MARK}` });
  assert.deepStrictEqual(canvasRequest({ origin, source: win, data: { type: 'synergy-loop:thread', channelId: '7', messageId: '12' } }, frames, loc), { type: 'thread', channelId: 7, messageId: 12 });
  for (const e of [
    { origin: 'https://evil.test', source: win, data }, { origin, source: {}, data }, { origin, source: win, data: { ...data, channelId: 'x' } },
    { origin, source: win, data: { ...data, id: 'x)[y' } }, { origin, source: win, data: { ...data, quote: ' ' } }, { origin, source: win, data: null },
    { origin, source: win, data: { type: 'synergy-loop:thread', channelId: '7', messageId: '../1' } },
  ]) assert.strictEqual(canvasRequest(e, frames, loc), null);
  const place = placeOf(`${origin}/canvas/${ID}?comment=${MARK}`, '', loc);
  assert.deepStrictEqual([place.app, place.title, place.key], ['loop', 'Canvas', `${origin}/canvas/${ID}`]);
  const s = step(step(closed, { type: 'open', place: placeOf(`${origin}/canvas/${ID}`, '', loc) }), { type: 'open', place });
  assert.deepStrictEqual([s.apps.length, s.apps[0].url], [1, place.url]);
  for (const p of [`/w/${ID}`, `/c/${ID}`, '/canvas/x', '/']) assert.strictEqual(placeOf(origin + p, '', loc), null);
});

const url = process.env.TEST_DATABASE_URL;
const PORT = 6300 + (process.pid % 90);
const KEY = ['AKIA', 'Z7Q4M2X9', 'K3P8W5T1'].join('');

test('a conversation’s canvas', { skip: !url && 'TEST_DATABASE_URL not set' }, async t => {
  const name = `chat_canvas_${process.pid}`;
  const admin = createDb({ connectionString: url });
  await admin.q(`DROP DATABASE IF EXISTS ${name}`);
  await admin.q(`CREATE DATABASE ${name}`);
  const dbUrl = Object.assign(new URL(url), { pathname: `/${name}` }).toString();
  const canvases = new Map(), dropped = [], edits = [];
  let down = false, text = 'hello';
  const suite = http.createServer(async (req, res) => {
    let raw = '';
    for await (const c of req) raw += c;
    const body = raw ? JSON.parse(raw) : null;
    res.setHeader('content-type', 'application/json');
    if (req.url.startsWith('/api/svc/canvases')) {
      if (down) { res.statusCode = 500; return res.end('{}'); }
      if (req.method === 'DELETE') { dropped.push(new URL(req.url, 'http://x').searchParams.get('source')); return res.end('{"kept":false}'); }
      canvases.set(body.source, body);
      return res.end(JSON.stringify({ id: ID, url: `https://loop.example.com/canvas/${ID}`, created: false }));
    }
    if (req.url === `/svc/pages/${ID}/content`) {
      edits.push({ method: req.method, as: req.headers['x-auth-request-email'], body });
      return res.end(JSON.stringify({ title: 'Canvas', markdown: text }));
    }
    res.end(JSON.stringify({
      holds: [], retention: [], updatedAt: '',
      dlp: { internalDomains: ['example.com'], types: [], rules: [{ id: 'keys', name: 'keys', enabled: true, mode: 'enforce', apps: [], labels: [], scope: 'anyone', types: [{ type: 'credentials', min: 1 }], action: 'block', tip: 'No secrets here.' }] },
    }));
  });
  await new Promise(r => suite.listen(0, '127.0.0.1', r));
  const at = `http://127.0.0.1:${suite.address().port}`;
  const chat = spawn(process.execPath, [path.join(__dirname, '..', 'server', 'index.js')], {
    env: { ...process.env, PORT: String(PORT), DATABASE_URL: dbUrl, DEV_USER_EMAIL: 'ann@example.com', NODE_ENV: 'test', PROXY_SHARED_SECRET: '', COMPLIANCE_TOKEN: 'test', ADMIN_INTERNAL_URL: at, LOOP_INTERNAL_URL: at, LOOP_COLLAB_INTERNAL_URL: at, CHAT_WEBHOOK_ALLOW_PRIVATE: '1' },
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
  const ch = Number((await ann('POST', '/channels', { name: 'plans', kind: 'private', workspaceId: ws })).id);
  const roles = () => Object.fromEntries(canvases.get(`chat:${ch}`).people.map(p => [p.email.split('@')[0], p.role]));
  const until = async fn => { for (let i = 0; i < 80; i++) { const v = await fn(); if (v) return v; await new Promise(r => setTimeout(r, 50)); } assert.fail('timed out'); };
  const last = async () => (await sql.q('SELECT body, user_id FROM messages WHERE channel_id = $1 ORDER BY id DESC LIMIT 1', [ch])).rows[0];

  await t.test('opens for members, and follows who joins and leaves', async () => {
    assert.equal((await eve('GET', `/channels/${ch}/canvas`)).status, 403);
    await ann('POST', `/channels/${ch}/invite`, { userId: bobId });
    assert.equal(canvases.size, 0);
    assert.deepEqual(await ann('GET', `/channels/${ch}/canvas`), { status: 200, url: `https://loop.example.com/canvas/${ID}`, edit: 'everyone', canManage: true });
    assert.equal((await bob('GET', `/channels/${ch}/canvas`)).canManage, false);
    assert.deepEqual(roles(), { ann: 'editor', bob: 'editor' });
    assert.equal(canvases.get(`chat:${ch}`).title, '#plans canvas');
    await bob('POST', `/channels/${ch}/leave`);
    assert.deepEqual(roles(), { ann: 'editor' });
    await ann('POST', `/channels/${ch}/invite`, { userId: bobId });
    await until(() => roles().bob);
  });

  await t.test('can be kept to the person who runs the channel', async () => {
    assert.equal((await bob('PATCH', `/channels/${ch}/canvas`, { edit: 'managers' })).status, 403);
    assert.equal((await ann('PATCH', `/channels/${ch}/canvas`, { edit: 'nobody' })).status, 400);
    assert.equal((await ann('PATCH', `/channels/${ch}/canvas`, { edit: 'managers' })).status, 200);
    assert.deepEqual(roles(), { ann: 'editor', bob: 'viewer' });
    await ann('PATCH', `/channels/${ch}/canvas`, { edit: 'everyone' });
    assert.deepEqual(roles(), { ann: 'editor', bob: 'editor' });
  });

  await t.test('agents read and change it under the same rules', async () => {
    assert.equal((await eve('GET', `/channels/${ch}/canvas/content`)).status, 403);
    assert.equal((await bob('GET', `/channels/${ch}/canvas/content`)).markdown, 'hello');
    await bob('POST', `/channels/${ch}/canvas/content`, { add: '# Hi', junk: 1 });
    assert.deepEqual(edits.at(-1), { method: 'POST', as: 'bob@example.com', body: { add: '# Hi' } });
    const n = edits.length;
    assert.equal((await bob('POST', `/channels/${ch}/canvas/content`, { add: `key ${KEY}` })).status, 422);
    assert.equal(edits.length, n);

    const writer = await ann('POST', `/hooks/channels/${ch}`, { name: 'Writer' });
    const hook = new URL(writer.address).pathname;
    assert.equal((await raw(null, 'GET', `${hook}/canvas`)).status, 403);
    assert.equal((await raw(null, 'POST', `${hook}/canvas`, { replace: 'Hi', with: '' })).status, 403);
    assert.equal((await raw(null, 'POST', `${hook}/canvas`, { add: KEY })).status, 422);
    assert.deepEqual(await raw(null, 'POST', `${hook}/canvas`, { add: 'from outside' }), { status: 200, ok: true, url: `https://loop.example.com/canvas/${ID}` });
    assert.match(edits.at(-1).as, /\.invalid$/);
    await sql.q('UPDATE channel_hooks SET out_url = $1, out_on = $2 WHERE channel_id = $3', ['https://agent.example.org/in', 'mention', ch]);
    assert.equal((await raw(null, 'GET', `${hook}/canvas`)).markdown, 'hello');
    text = `secret ${KEY}`;
    assert.equal((await raw(null, 'GET', `${hook}/canvas`)).status, 422);
    text = 'hello';
  });

  await t.test('a mention becomes a message to that person', async () => {
    const tell = (by, mentions, source = `chat:${ch}`) => raw(null, 'POST', '/api/svc/canvas/mentions', { source, by, mentions });
    const person = async who => (await sql.q('SELECT name FROM users WHERE email = $1', [`${who}@example.com`])).rows[0].name;
    const bobName = await person('bob');
    assert.deepEqual(await tell('ann@example.com', [{ email: 'bob@example.com', text: `Ask @${bobName}` }, { email: 'eve@example.com', text: 'x' }]), { status: 200, posted: true });
    assert.equal((await last()).body, `@${bobName} in the [canvas](https://loop.example.com/canvas/${ID})\n> Ask @${bobName}`);
    assert.equal((await bob('GET', '/me')).channels.find(c => Number(c.id) === ch).has_mention, true);
    const before = (await sql.q('SELECT count(*)::int AS n FROM messages')).rows[0].n;
    assert.equal((await tell('eve@example.com', [{ email: 'bob@example.com', text: 'x' }])).posted, false);
    assert.equal((await tell('ann@example.com', [{ email: 'eve@example.com', text: 'x' }])).posted, false);
    assert.equal((await tell('ann@example.com', [{ email: 'bob@example.com' }], 'chat:x')).status, 400);
    assert.equal((await sql.q('SELECT count(*)::int AS n FROM messages')).rows[0].n, before);
    await tell('ann@example.com', [{ email: 'bob@example.com', text: `the key is ${KEY}` }]);
    assert.ok(!(await last()).body.includes(KEY));
  });

  await t.test('is read only in an archived channel, and goes with a deleted one', async () => {
    await ann('POST', `/channels/${ch}/archive`);
    await until(() => roles().ann === 'viewer');
    assert.equal((await bob('GET', `/channels/${ch}/canvas`)).status, 200);
    assert.equal((await ann('GET', `/channels/${ch}/canvas`)).canManage, false);
    assert.equal((await ann('POST', `/channels/${ch}/canvas/content`, { add: 'x' })).status, 409);
    down = true;
    assert.equal((await ann('DELETE', `/channels/${ch}`)).status, 502);
    assert.equal((await ann('GET', '/me')).archived.length, 1);
    down = false;
    assert.equal((await ann('DELETE', `/channels/${ch}`)).status, 200);
    assert.deepEqual(dropped, [`chat:${ch}`]);
  });
});
