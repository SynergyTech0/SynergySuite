const test = require('node:test');
const assert = require('node:assert');
const http = require('node:http');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { spawn } = require('node:child_process');
const { createDb } = require('@synergy/db');
const { cleanFileName, messageFor } = require('../server/files');

const url = process.env.TEST_DATABASE_URL;
const PORT = 6000 + (process.pid % 90);

test('file names and messages are safe', () => {
  assert.equal(cleanFileName('../../etc/a\u202egpj.png'), 'agpj.png');
  assert.equal(cleanFileName('C:\\x\\clip.mp4'), 'clip.mp4');
  assert.ok(cleanFileName(`${'a'.repeat(400)}.mp4`).endsWith('.mp4'));
  assert.equal(messageFor({ name: 'a](http://x).png', url: 'https://d/?preview=1', size: 2048 }, 'hi'), '📎 [a)(http://x).png](https://d/?preview=1) · 2 KB\nhi');
});

test('channel files live in Drive', { skip: !url && 'TEST_DATABASE_URL not set' }, async t => {
  const name = `chat_files_${process.pid}`;
  const admin = createDb({ connectionString: url });
  await admin.q(`DROP DATABASE IF EXISTS ${name}`);
  await admin.q(`CREATE DATABASE ${name}`);
  const dbUrl = Object.assign(new URL(url), { pathname: `/${name}` }).toString();
  const libs = new Map();
  const items = new Map();
  const drive = http.createServer(async (req, res) => {
    const u = new URL(req.url, 'http://d');
    const chunks = [];
    try { for await (const c of req) chunks.push(c); } catch { return; }
    const body = Buffer.concat(chunks);
    const who = req.headers['x-auth-request-email'];
    const json = (code, o) => { res.writeHead(code, { 'content-type': 'application/json' }); res.end(JSON.stringify(o)); };
    const src = /^\/api\/svc\/libraries\/(chat:\d+)$/.exec(u.pathname)?.[1];
    if (src) {
      if (req.headers['x-proxy-auth-secret'] !== 'test') return json(401, {});
      const lib = libs.get(src) || { id: randomUUID(), members: [] };
      const b = req.method === 'PUT' ? JSON.parse(body) : { members: [] };
      libs.set(src, { ...lib, name: b.name || lib.name, members: b.members.map(m => m.email) });
      return json(200, { id: lib.id });
    }
    const can = id => [...libs.values()].some(l => l.id === id && l.members.includes(who));
    if (u.pathname === '/api/upload') {
      const library = u.searchParams.get('library');
      if (!can(library) || u.searchParams.get('keepBoth') !== '1') return json(404, { error: 'no' });
      const it = { id: randomUUID(), name: u.searchParams.get('path'), library, body };
      items.set(it.id, it);
      return json(200, { id: it.id, name: it.name });
    }
    const it = items.get(u.pathname.split('/')[3]);
    if (!it || !can(it.library)) return json(404, { error: 'no' });
    const range = /^bytes=(\d+)-(\d+)$/.exec(req.headers.range || '');
    const out = range ? it.body.subarray(+range[1], +range[2] + 1) : it.body;
    res.writeHead(range ? 206 : 200, { 'content-type': 'video/mp4', 'x-content-type-options': 'nosniff', 'set-cookie': 'a=b', 'content-length': out.length,
      ...(range && { 'content-range': `bytes ${range[1]}-${range[2]}/${it.body.length}` }) });
    res.end(out);
  });
  await new Promise(r => drive.listen(0, '127.0.0.1', r));
  const child = spawn(process.execPath, [path.join(__dirname, '..', 'server', 'index.js')], {
    env: {
      ...process.env, DATABASE_URL: dbUrl, PORT: String(PORT), PROXY_SHARED_SECRET: 'test', SUITE_DOMAIN: 'example.com', NODE_ENV: 'test',
      DEV_USER_EMAIL: '', DRIVE_INTERNAL_URL: `http://127.0.0.1:${drive.address().port}`, CHAT_MAX_FILE_MB: '1',
    },
    stdio: 'inherit',
  });
  t.after(async () => {
    if (child.exitCode == null) await new Promise(r => { child.once('exit', r); child.kill(); });
    drive.closeAllConnections(); drive.close();
    await admin.q(`DROP DATABASE IF EXISTS ${name}`);
    await admin.close();
  });
  const base = `http://127.0.0.1:${PORT}`;
  for (let i = 0; i < 200 && !await fetch(`${base}/healthz`).then(r => r.ok, () => false); i++) await new Promise(r => setTimeout(r, 100));
  const call = (person, method, route, body, type = 'application/json', extra = {}) => fetch(`${base}${route}`, {
    method, body, duplex: 'half',
    headers: { ...(body && { 'content-type': type }), 'x-proxy-auth-secret': 'test', 'x-auth-request-email': `${person}@example.com`, 'x-auth-request-preferred-username': person, ...extra },
  });
  const api = async (person, method, route, body) => (await call(person, method, `/api${route}`, body && JSON.stringify(body))).json();
  const send = (person, ch, file, body) => call(person, 'POST', `/api/channels/${ch}/files?name=${encodeURIComponent(file)}`, body, 'application/octet-stream');
  const me = await api('Ann', 'GET', '/me');
  const ben = await api('Ben', 'GET', '/me');
  const ch = (await api('Ann', 'POST', '/channels', { name: 'films', kind: 'private', workspaceId: me.activeWorkspace })).id;
  const movie = Buffer.alloc(700 * 1024, 7);
  let id;

  await t.test('a member posts a file, and only members can open it', async () => {
    assert.equal(me.driveUrl, 'https://drive.example.com');
    const f = await (await send('Ann', ch, 'clip.mp4', movie)).json();
    id = f.id;
    assert.match(f.body, /^📎 \[clip\.mp4\]\(https:\/\/drive\.example\.com\/\?library=[\w-]+&preview=[\w-]+\) · 700 KB$/u);
    assert.ok(items.get(id).body.equals(movie));
    const r = await call('Ann', 'GET', `/api/channels/${ch}/files/${id}`, undefined, undefined, { range: 'bytes=10-19' });
    assert.equal(r.status, 206);
    assert.equal(r.headers.get('content-range'), `bytes 10-19/${movie.length}`);
    assert.equal(r.headers.get('set-cookie'), null);
    assert.equal((await r.arrayBuffer()).byteLength, 10);
    assert.equal((await send('Ben', ch, 'x.txt', 'x')).status, 403);
    assert.equal((await call('Ben', 'GET', `/api/channels/${ch}/files/${id}`)).status, 403);
    assert.equal((await call('Ann', 'GET', `/api/channels/${ch}/files/..%2f..%2fsvc`)).status, 404);
  });

  await t.test('empty, oversized and nameless files are refused', async () => {
    assert.equal((await send('Ann', ch, 'big.bin', Buffer.alloc(1024 * 1024 + 1))).status, 413);
    const slow = new ReadableStream({ start(c) { for (let i = 0; i < 20; i++) c.enqueue(new Uint8Array(100 * 1024)); c.close(); } });
    assert.ok(await send('Ann', ch, 'big.bin', slow).then(r => r.status === 413, () => true));
    assert.equal((await send('Ann', ch, '', 'x')).status, 400);
    assert.equal((await send('Ann', ch, 'none.txt', Buffer.alloc(0))).status, 400);
    assert.equal((await call('Ann', 'POST', `/api/channels/${ch}/files?name=a.txt`, 'x', 'text/plain')).status, 415);
  });

  await t.test('people who join can open files; people who leave can’t', async () => {
    const members = () => libs.get(`chat:${ch}`).members;
    await api('Ann', 'POST', `/channels/${ch}/invite`, { userId: ben.me.id });
    assert.equal((await call('Ben', 'GET', `/api/channels/${ch}/files/${id}`)).status, 200);
    assert.ok(members().includes('ben@example.com'));
    await api('Ben', 'POST', `/channels/${ch}/leave`);
    assert.ok(!members().includes('ben@example.com'));
  });

  await t.test('an agent posts a file through its webhook', async () => {
    const h = await api('Ann', 'POST', `/hooks/channels/${ch}`, { name: 'Duet' });
    const at = new URL(h.address).pathname;
    const r = await fetch(`${base}${at}?name=voice.mp3&text=Listen`, { method: 'POST', body: movie, headers: { 'content-type': 'application/octet-stream' } });
    const posted = await r.json();
    assert.equal(r.status, 200, JSON.stringify(posted));
    const m = (await api('Ann', 'GET', `/channels/${ch}/messages`)).find(x => Number(x.id) === posted.id);
    assert.equal(Number(m.user_id), Number(h.userId));
    assert.match(m.body, /^📎 \[voice\.mp3\]\(.+\) · 700 KB\nListen$/u);
    const form = await fetch(`${base}${at}?name=a.txt`, { method: 'POST', body: 'x', headers: { 'content-type': 'application/x-www-form-urlencoded' } });
    assert.equal(form.status, 200);
    assert.equal((await fetch(`${base}${at}?name=a.txt`, { method: 'POST', body: '{}', headers: { 'content-type': 'application/json' } })).status, 415);
    assert.equal((await fetch(`${base}${at}?name=a.txt&thread=999999`, { method: 'POST', body: 'x' })).status, 400);
  });

  await t.test('deleting the channel closes its library', async () => {
    assert.ok((await api('Ann', 'DELETE', `/channels/${ch}`)).ok);
    assert.equal(libs.get(`chat:${ch}`).members.length, 0);
  });
});
