const test = require('node:test');
const assert = require('node:assert');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { pathToFileURL } = require('node:url');
const WebSocket = require('ws');
const { createDb } = require('@synergy/db');

const load = () => import(pathToFileURL(path.join(__dirname, '../web/src/huddles.js')));

test('the web app keeps the live list right and rings only when it should', async () => {
  const h = await load();
  const one = { id: 1, channelId: 7, here: [2], endedAt: null };
  let list = h.putHuddle([], one);
  list = h.putHuddle(list, { ...one, here: [2, 3] });
  assert.deepStrictEqual([list.length, [...h.inHuddle(list)]], [1, [2, 3]]);
  assert.strictEqual(h.huddleIn(list, '7').id, 1);
  assert.strictEqual(h.shouldRing({ id: 9 }, list, {}, false), true);
  assert.strictEqual(h.shouldRing({ id: 9 }, list, {}, true), false);
  assert.strictEqual(h.shouldRing({ id: 9 }, list, { notify: 'off' }, false), false);
  assert.strictEqual(h.shouldRing({ id: 3 }, list, {}, false), false);
  assert.strictEqual(h.ringOver({ huddle: one }, { ...one, here: [9] }, 9), true);
  assert.strictEqual(h.ringOver({ huddle: one }, { ...one, here: [3] }, 9), false);
  assert.strictEqual(h.ringOver({ huddle: one }, { ...one, here: [], endedAt: 'x' }, 9), true);
  assert.deepStrictEqual(h.putHuddle(list, { ...one, endedAt: 'x' }), []);
  assert.strictEqual(h.putHuddle([{ id: 2, channelId: 7, here: [] }], { ...one, endedAt: 'x' }).length, 1);
  assert.strictEqual(h.lasted('2027-01-01T10:00:00Z', '2027-01-01T11:05:00Z'), '1 hr 5 min');
  assert.strictEqual(h.namesOf([2, 1, 3, 4], { 2: { name: 'Ben' }, 3: { name: 'Cam' }, 4: { name: 'Di' } }, { id: 1 }), 'You, Ben and 2 more');
});

test('only the huddle itself can close its panel or open its thread', async () => {
  const { callRequest, placeOf } = await import(pathToFileURL(path.join(__dirname, '../web/src/inapp.js')));
  const loc = new URL('https://chat.example.com/');
  const call = placeOf('https://meet.example.com/room/huddle-1', '', loc);
  const board = placeOf('https://whiteboard.example.com/b/x', '', loc);
  const mine = {}, other = {};
  const frames = new Map([[call.key, { contentWindow: mine }], [board.key, { contentWindow: other }]]);
  const from = (source, origin, type) => callRequest({ source, origin, data: { type } }, [call, board], frames);
  assert.strictEqual(from(mine, 'https://meet.example.com', 'synergy:left').app.key, 'meet');
  assert.strictEqual(from(mine, 'https://meet.example.com', 'synergy:thread').type, 'synergy:thread');
  assert.strictEqual(from(mine, 'https://evil.test', 'synergy:left'), null);
  assert.strictEqual(from(other, 'https://whiteboard.example.com', 'synergy:left'), null);
  assert.strictEqual(from(mine, 'https://meet.example.com', 'synergy:open'), null);
});

const url = process.env.TEST_DATABASE_URL;
const PORT = 6200 + (process.pid % 90);

test('a huddle from start to end', { skip: !url && 'TEST_DATABASE_URL not set' }, async t => {
  const name = `chat_huddle_${process.pid}`;
  const admin = createDb({ connectionString: url });
  await admin.q(`DROP DATABASE IF EXISTS ${name}`);
  await admin.q(`CREATE DATABASE ${name}`);
  const dbUrl = Object.assign(new URL(url), { pathname: `/${name}` }).toString();
  const db = createDb({ connectionString: dbUrl });
  const child = spawn(process.execPath, [path.join(__dirname, '..', 'server', 'index.js')], {
    env: { ...process.env, DATABASE_URL: dbUrl, PORT: String(PORT), PROXY_SHARED_SECRET: 'test', SUITE_DOMAIN: 'example.com', NODE_ENV: 'test', DEV_USER_EMAIL: '', COMPLIANCE_TOKEN: '' },
    stdio: 'inherit',
  });
  const sockets = [];
  t.after(async () => {
    sockets.forEach(s => s.terminate());
    if (child.exitCode == null) await new Promise(r => { child.once('exit', r); child.kill(); });
    await db.close();
    await admin.q(`DROP DATABASE IF EXISTS ${name}`);
    await admin.close();
  });
  const base = `http://127.0.0.1:${PORT}`;
  for (let i = 0; !await fetch(`${base}/healthz`).then(r => r.ok, () => false); i++) {
    if (i > 100) throw new Error('server did not start');
    await new Promise(r => setTimeout(r, 200));
  }
  const head = (email, who) => ({ 'x-proxy-auth-secret': 'test', 'x-auth-request-email': email, 'x-auth-request-preferred-username': who });
  const send = async (method, route, body, headers) => {
    const r = await fetch(`${base}${route}`, { method, body: body && JSON.stringify(body), headers: { 'content-type': 'application/json', ...headers } });
    return { status: r.status, body: await r.json() };
  };
  const person = async (email, who) => {
    const call = (method, route, body) => send(method, `/api${route}`, body, head(email, who));
    const me = (await call('GET', '/me')).body;
    const seen = [];
    const ws = new WebSocket(`ws://127.0.0.1:${PORT}/ws`, { headers: head(email, who) });
    sockets.push(ws);
    await new Promise((res, rej) => { ws.once('open', res); ws.once('error', rej); });
    ws.on('message', m => seen.push(JSON.parse(m)));
    return { call, email, id: Number(me.me.id), ws: Number(me.activeWorkspace), seen, got: type => seen.filter(e => e.type === type) };
  };
  const ann = await person('ann@example.com', 'Ann');
  const ben = await person('Ben@example.com', 'Ben');
  const eve = await person('eve@example.com', 'Eve');
  const svc = (route, body, headers = { 'x-proxy-auth-secret': 'test' }) => send('POST', `/api/svc/huddles/${route}`, body, headers);
  const settle = () => new Promise(r => setTimeout(r, 250));

  const ch = (await ann.call('POST', '/channels', { name: 'design', kind: 'private', workspaceId: ann.ws })).body;
  await ann.call('POST', `/channels/${ch.id}/invite`, { userId: ben.id });

  assert.strictEqual((await eve.call('POST', `/channels/${ch.id}/huddle`)).status, 403);
  const [a, b] = await Promise.all([ann.call('POST', `/channels/${ch.id}/huddle`), ben.call('POST', `/channels/${ch.id}/huddle`)]);
  assert.deepStrictEqual([a.status, b.status], [200, 200]);
  assert.strictEqual(a.body.url, b.body.url);
  assert.strictEqual([a, b].filter(x => x.body.started).length, 1);
  const room = a.body.url.split('/room/')[1];
  assert.match(a.body.url, /^https:\/\/meet\.example\.com\/room\/huddle-[0-9a-f]{32}$/);
  await settle();
  assert.strictEqual(ben.got('message.new').filter(e => e.message.huddle).length, 1);
  assert.strictEqual(ben.got('huddle.ring').length + ann.got('huddle.ring').length, 0);
  const id = a.body.huddle.id;

  assert.strictEqual((await svc('access', { room, email: 'ann@example.com' }, {})).status, 404);
  assert.deepStrictEqual((await svc('access', { room, email: 'ANN@example.com' })).body, { ok: true, title: 'Huddle in #design' });
  assert.strictEqual((await svc('access', { room: `${room}__b2`, email: 'ben@example.com' })).body.ok, true);
  for (const bad of [{ room, email: 'eve@example.com' }, { room, email: '' }, { room: `huddle-${'0'.repeat(32)}`, email: 'ann@example.com' }, {}]) {
    assert.strictEqual((await svc('access', bad)).body.ok, false);
  }
  assert.strictEqual((await send('POST', '/api/svc/huddles/present', { rooms: [] }, head('ann@example.com', 'Ann'))).status, 200);
  assert.strictEqual((await svc('present', { rooms: [] }, {})).status, 404);

  const first = await svc('present', { rooms: [{ name: room, people: ['ann@example.com', 'eve@example.com'] }, { name: `${room}__b1`, people: ['ben@example.com'] }] });
  assert.deepStrictEqual(first.body, { remove: [{ room, identity: 'eve@example.com' }], open: 1 });
  await settle();
  const now = ben.got('huddle').at(-1).huddle;
  assert.deepStrictEqual([...now.here].sort(), [ann.id, ben.id].sort());
  assert.strictEqual(eve.got('huddle').length, 0);
  assert.strictEqual(eve.got('message.new').length, 0);
  assert.deepStrictEqual((await eve.call('GET', `/huddles?ws=${eve.ws}`)).body, { live: [], recent: [] });
  assert.strictEqual((await ann.call('GET', `/huddles?ws=${ann.ws}`)).body.live.length, 1);
  const told = ben.got('huddle').length;
  await svc('present', { rooms: [{ name: room, people: ['ann@example.com', 'ben@example.com'] }] });
  await settle();
  assert.strictEqual(ben.got('huddle').length, told);

  assert.strictEqual((await eve.call('POST', `/huddles/${id}/invite`, { userIds: [ben.id] })).status, 404);
  assert.strictEqual((await ann.call('POST', `/huddles/${id}/invite`, { userIds: [eve.id] })).status, 400);
  assert.deepStrictEqual((await ann.call('POST', `/huddles/${id}/invite`, { userIds: [ben.id, eve.id] })).body, { ok: true, rang: 1 });
  await settle();
  assert.deepStrictEqual([ben.got('huddle.ring').length, eve.got('huddle.ring').length], [1, 0]);
  assert.strictEqual(ben.got('huddle.ring')[0].from.name, 'Ann');

  await ben.call('POST', `/channels/${ch.id}/leave`);
  assert.deepStrictEqual((await svc('present', { rooms: [{ name: room, people: ['ann@example.com', 'ben@example.com'] }] })).body.remove, [{ room, identity: 'ben@example.com' }]);

  assert.strictEqual((await svc('present', { rooms: [] })).body.open, 1);
  assert.strictEqual((await svc('present', { rooms: [{ name: room, people: ['ann@example.com'] }] })).body.open, 1);
  await svc('present', { rooms: [] });
  await db.q(`UPDATE huddles SET started_at = now() - interval '12 minutes', empty_since = now() - interval '25 seconds' WHERE id = $1`, [id]);
  assert.strictEqual((await svc('present', { rooms: [] })).body.open, 0);
  await settle();
  const last = ann.got('huddle').at(-1).huddle;
  assert.ok(last.endedAt && last.here.length === 0 && last.everyone.length === 2);
  const edited = ann.got('message.edited').at(-1).message;
  assert.strictEqual(edited.body, '📞 huddle ended after 12 min');
  assert.ok(edited.huddle.endedAt && edited.huddle.everyone.length === 2);
  assert.strictEqual((await ann.call('GET', `/channels/${ch.id}/messages`)).body.find(m => m.huddle).huddle.id, id);
  assert.strictEqual((await ann.call('GET', `/huddles?ws=${ann.ws}`)).body.recent.length, 1);
  assert.strictEqual((await svc('access', { room, email: 'ann@example.com' })).body.ok, false);
  assert.deepStrictEqual((await svc('present', { rooms: [{ name: room, people: ['ann@example.com'] }] })).body.remove, [{ room, identity: 'ann@example.com' }]);

  const again = (await ann.call('POST', `/channels/${ch.id}/huddle`)).body;
  assert.ok(again.started && again.url !== a.body.url);
  await db.q(`UPDATE huddles SET empty_since = now() - interval '30 seconds' WHERE id = $1`, [again.huddle.id]);
  assert.strictEqual((await svc('present', { rooms: [] })).body.open, 1);
  await db.q(`UPDATE huddles SET empty_since = now() - interval '3 minutes' WHERE id = $1`, [again.huddle.id]);
  assert.strictEqual((await svc('present', { rooms: [] })).body.open, 0);
  await settle();
  assert.match(ann.got('message.edited').at(-1).message.body, /nobody joined/);

  const dm = (await ann.call('POST', '/dms', { userId: eve.id, workspaceId: ann.ws })).body;
  await ann.call('POST', `/channels/${dm.id}/huddle`);
  await settle();
  assert.deepStrictEqual([eve.got('huddle.ring').length, ann.got('huddle.ring').length, ben.got('huddle.ring').length], [1, 0, 1]);
  assert.strictEqual((await svc('access', { room: (await eve.call('POST', `/channels/${dm.id}/huddle`)).body.url.split('/room/')[1], email: 'eve@example.com' })).body.title, 'Huddle');

  await ann.call('POST', `/channels/${ch.id}/archive`);
  assert.strictEqual((await ann.call('POST', `/channels/${ch.id}/huddle`)).status, 409);
});
