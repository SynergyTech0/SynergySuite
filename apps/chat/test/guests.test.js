const test = require('node:test');
const assert = require('node:assert');
const http = require('node:http');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { pathToFileURL } = require('node:url');
const WebSocket = require('ws');
const { createDb } = require('@synergy/db');

const web = file => import(pathToFileURL(path.join(__dirname, '../web/src', file)));
const wait = ms => new Promise(r => setTimeout(r, ms));
const FILE = '0b5e2d2c-1111-4222-8333-444455556666';
const BOARD = '1b5e2d2c-1111-4222-8333-444455556666';

test('a message can’t put code into the page of whoever reads it', async () => {
  const { renderBody } = await web('render.js');
  const people = [{ name: 'Bob "B" Ray' }, { name: 'Ann' }];
  for (const text of [
    '[x](https://a.test/"onmouseover="alert`1`)', 'https://a.test/"onmouseover="alert(1)', '[x](https://a.test/https://b.test/onmouseover=location=name//)',
    '[x](https://a.test/@Ann/onmouseover=alert)', '[x](https://a.test/`c`/onmouseover=x)', '[https://a.test/"onfocus=x](https://b.test)', '<img src=x onerror=alert(1)>',
    '**[x](https://a.test/**b**"onclick=x)**', '\u00000\u0000[x](https://a.test)\u00001\u0000', '```\n"<b onclick=x>\n```',
  ]) {
    const html = renderBody(text, people);
    for (const tag of html.match(/<[^>]*>/g) || []) {
      assert.match(tag, /^<(\/?(code|strong|del|em|pre|ul|ol|li|blockquote|a|span)|br\/|pre class="codeblock"|span class="mention"|a href="https?:\/\/[^"\s<>]+" target="_blank" rel="noopener noreferrer")>$/, text);
    }
    assert.ok(!html.includes('\u0000'));
  }
  assert.strictEqual(renderBody('**hi** @Ann see [the _plan_](https://a.test/?a=1&b=2) `x` @here', people),
    '<strong>hi</strong> <span class="mention">@Ann</span> see <a href="https://a.test/?a=1&amp;b=2" target="_blank" rel="noopener noreferrer">the _plan_</a> <code>x</code> <span class="mention">@here</span>');
  assert.match(renderBody('go https://a.test/b_c_d now', []), />https:\/\/a\.test\/b_c_d<\/a> now$/);
});

test('a guest reads a canvas as a page', async () => {
  const { renderBody } = await web('render.js');
  const page = renderBody('# Key <b>dates\n\n- [x] Sign\n- [ ] Pay\n\n| Who | When |\n| --- | --- |\n| **Ann** | a \\| b |\n\n---\n\nEnd', [], { page: true });
  assert.strictEqual(page.replace(/\n+/g, ''), '<h2>Key &lt;b&gt;dates</h2><p class="page-task">☑ Sign</p><p class="page-task">☐ Pay</p><table><tr><th>Who</th><th>When</th></tr><tr><td><strong>Ann</strong></td><td>a | b</td></tr></table><hr/>End');
  assert.ok(!renderBody('# not a heading', []).includes('<h'));
});

test('guests reach only the listed calls', () => {
  const { mayUse } = require('../server/guests');
  for (const [m, p] of [['GET', '/channels/1/messages'], ['HEAD', `/channels/1/files/${FILE}`], ['POST', '/channels/1/huddle'], ['GET', '/channels/1/canvas/content'], ['POST', '/dms']]) assert.ok(mayUse(m, p), p);
  for (const [m, p] of [
    ['POST', '/channels'], ['DELETE', '/channels/1'], ['POST', '/channels/1/join'], ['POST', '/channels/1/invite'], ['POST', '/channels/1/archive'], ['POST', '/workspaces'],
    ['POST', '/search'], ['PATCH', '/channels/1/canvas'], ['POST', '/channels/1/canvas/content'], ['GET', '/channels/1/canvas'], ['POST', '/channels/1/whiteboard/drawing'], ['POST', '/emoji'], ['PUT', '/groups/1'],
    ['GET', '/channels/1/guests'], ['POST', '/channels/1/guests'], ['GET', '/ai'], ['GET', '/channels/1/messages/'], ['GET', '/channels/1/messages/x'], ['GET', `/channels/1/files/${FILE}/x`],
  ]) assert.ok(!mayUse(m, p), `${m} ${p}`);
});

test('a fresh ticket doesn’t reload a board or a call that is already open', async () => {
  const { placeOf, inAppReducer: step, interruptsCall, closed } = await web('inapp.js');
  const loc = new URL('https://chat.example.com/guest');
  const at = url => placeOf(url, '', loc);
  const board = `https://whiteboard.example.com/guest/${BOARD}`, room = 'https://meet.example.com/room/huddle-1';
  let s = step(closed, { type: 'open', place: at(`${board}#one`) });
  s = step(s, { type: 'open', place: at(`${board}#two`) });
  assert.deepStrictEqual([s.apps.length, s.apps[0].url], [1, `${board}#one`]);
  s = step(s, { type: 'open', place: at(`${room}#guest=1`) });
  assert.strictEqual(interruptsCall(s, at(`${room}#guest=2`)), false);
  assert.strictEqual(interruptsCall(s, at('https://meet.example.com/room/huddle-2#guest=2')), true);
});

const url = process.env.TEST_DATABASE_URL;
const PORT = 6400 + (process.pid % 90);

test('a guest from the invitation to the end of their access', { skip: !url && 'TEST_DATABASE_URL not set' }, async t => {
  const name = `chat_guests_${process.pid}`;
  const admin = createDb({ connectionString: url });
  await admin.q(`DROP DATABASE IF EXISTS ${name}`);
  await admin.q(`CREATE DATABASE ${name}`);
  const dbUrl = Object.assign(new URL(url), { pathname: `/${name}` }).toString();
  const db = createDb({ connectionString: dbUrl });
  const calls = [];
  const suite = http.createServer(async (req, res) => {
    const bits = [];
    for await (const c of req) bits.push(c);
    const raw = Buffer.concat(bits).toString();
    const as = req.headers['x-auth-request-email'];
    calls.push({ to: `${req.method} ${req.url.split('?')[0]}`, as, raw });
    res.setHeader('content-type', 'application/json');
    if (req.url === '/api/svc/boards') return res.end(JSON.stringify({ id: BOARD, url: `https://whiteboard.example.com/b/${BOARD}`, created: false }));
    if (req.url.startsWith('/api/svc/canvases')) return res.end(JSON.stringify({ id: FILE, url: `https://loop.example.com/canvas/${FILE}`, created: false }));
    if (req.url.endsWith('/content') && req.url.startsWith('/svc/pages')) return res.end(JSON.stringify({ title: 'Plan', markdown: 'The plan', markers: ['secret'] }));
    res.end('{}');
  });
  await new Promise(r => suite.listen(0, '127.0.0.1', r));
  const at = `http://127.0.0.1:${suite.address().port}`;
  const child = spawn(process.execPath, [path.join(__dirname, '..', 'server', 'index.js')], {
    env: { ...process.env, DATABASE_URL: dbUrl, PORT: String(PORT), PROXY_SHARED_SECRET: 'test', SUITE_DOMAIN: 'example.com', NODE_ENV: 'test', DEV_USER_EMAIL: '', COMPLIANCE_TOKEN: '',
      WHITEBOARD_INTERNAL_URL: at, LOOP_INTERNAL_URL: at, LOOP_COLLAB_INTERNAL_URL: at, DRIVE_INTERNAL_URL: at, PLANNER_INTERNAL_URL: at, CHAT_GUEST_SWEEP_MS: '600' },
    stdio: 'inherit',
  });
  const sockets = [];
  t.after(async () => {
    sockets.forEach(s => s.terminate());
    if (child.exitCode == null) await new Promise(r => { child.once('exit', r); child.kill(); });
    suite.closeAllConnections(); suite.close();
    await db.close();
    await admin.q(`DROP DATABASE IF EXISTS ${name}`);
    await admin.close();
  });
  const base = `http://127.0.0.1:${PORT}`;
  for (let i = 0; !await fetch(`${base}/healthz`).then(r => r.ok, () => false); i++) {
    if (i > 100) throw new Error('server did not start');
    await wait(200);
  }
  const head = (email, who) => ({ 'x-proxy-auth-secret': 'test', 'x-auth-request-email': email, 'x-auth-request-preferred-username': who });
  const send = async (method, route, body, headers) => {
    const r = await fetch(`${base}${route}`, { method, body: body && JSON.stringify(body), headers: { 'content-type': 'application/json', ...headers } });
    return { status: r.status, body: await r.json().catch(() => null), cookie: r.headers.get('set-cookie') };
  };
  const listen = async (route, headers) => {
    const seen = [];
    const ws = new WebSocket(`ws://127.0.0.1:${PORT}${route}`, { headers });
    sockets.push(ws);
    const gone = new Promise(r => ws.once('close', r));
    await new Promise((res, rej) => { ws.once('open', res); ws.once('error', rej); ws.on('message', m => seen.push(JSON.parse(m))); });
    return { seen, gone, got: type => seen.filter(e => e.type === type) };
  };
  const person = async (email, who) => {
    const call = (method, route, body) => send(method, `/api${route}`, body, head(email, who));
    const me = (await call('GET', '/me')).body;
    return { call, id: Number(me.me.id), ws: Number(me.activeWorkspace), ...await listen('/ws', head(email, who)) };
  };
  const ann = await person('ann@example.com', 'Ann');
  const ben = await person('ben@example.com', 'Ben');
  const eve = await person('eve@example.com', 'Eve');
  const make = async (who, title, kind = 'private') => (await who.call('POST', '/channels', { name: title, kind, workspaceId: who.ws })).body;
  const deal = await make(ann, 'deal'), other = await make(ann, 'other'), secret = await make(eve, 'secret'), open = await make(ann, 'open', 'public');
  await ann.call('POST', `/channels/${deal.id}/invite`, { userId: ben.id });
  const old = (await ann.call('POST', `/channels/${deal.id}/messages`, { body: 'from before the guest' })).body;
  const hidden = (await eve.call('POST', `/channels/${secret.id}/messages`, { body: 'zebra plan' })).body;

  const dana = { name: 'Dana Lee', email: 'Dana@Client.test' };
  const invite = (who, ch, b = dana) => who.call('POST', `/channels/${ch.id}/guests`, b);
  assert.strictEqual((await invite(ben, deal)).status, 403);
  assert.strictEqual((await invite(eve, deal)).status, 404);
  assert.strictEqual((await invite(ann, deal, { ...dana, email: 'nope' })).status, 400);
  assert.strictEqual((await invite(ann, deal, { ...dana, name: 'Ben' })).status, 409);
  assert.strictEqual((await invite(ann, deal, { ...dana, email: 'BEN@example.com' })).status, 409);
  assert.strictEqual((await invite(ann, deal, { ...dana, endsAt: '2020-01-01' })).status, 400);
  const general = (await ann.call('GET', '/me')).body.channels.find(c => c.name === 'general');
  assert.notStrictEqual((await invite(ann, general)).status, 200);

  const first = (await invite(ann, deal)).body;
  const made = (await invite(ann, deal)).body;
  const tokenOf = r => new URL(r.link).hash.slice('#join='.length);
  assert.match(made.link, /^https:\/\/chat\.example\.com\/guest#join=[\w-]{43}$/);
  assert.strictEqual(made.guest.email, 'dana@client.test');
  assert.strictEqual((await send('POST', '/guest/api/invitation', { token: tokenOf(first) })).status, 410);
  const asked = (await send('POST', '/guest/api/invitation', { token: tokenOf(made) })).body;
  assert.deepStrictEqual([asked.by, asked.channels, asked.name], ['Ann', ['deal'], 'Dana Lee']);
  assert.strictEqual((await send('GET', '/guest/api/me')).status, 401);
  assert.strictEqual((await send('GET', '/guest/api/me', null, head('ann@example.com', 'Ann'))).status, 401);
  assert.strictEqual((await send('POST', '/guest/api/join', { token: tokenOf(made) }, { origin: 'https://evil.test' })).status, 403);
  const joins = await Promise.all([1, 2].map(() => send('POST', '/guest/api/join', { token: tokenOf(made) })));
  assert.deepStrictEqual(joins.map(j => j.status).sort(), [200, 410]);
  const set = joins.find(j => j.status === 200).cookie;
  assert.match(set, /^chat_guest=[\w-]{43}; Max-Age=\d+; Path=\/guest; .*HttpOnly;.*SameSite=Lax$/);
  const cookie = { cookie: set.split(';')[0] };
  const g = (method, route, body, extra) => send(method, `/guest/api${route}`, body, { ...cookie, ...extra });
  const id = made.guest.id;

  assert.strictEqual((await send('GET', '/api/me', null, cookie)).status, 401);
  await assert.rejects(listen('/guest/ws', {}));
  await assert.rejects(listen('/guest/ws', { ...cookie, origin: 'https://evil.test' }));
  const live = await listen('/guest/ws', cookie);
  await wait(200);
  assert.deepStrictEqual([...live.got('hello')[0].online].sort(), [ann.id, ben.id, id].sort());
  assert.ok(ben.got('presence').some(e => e.userId === id && e.online));
  assert.ok(!eve.got('presence').some(e => e.userId === id));

  const me = (await g('GET', '/me')).body;
  assert.deepStrictEqual(me.channels.map(c => c.name), ['deal']);
  assert.deepStrictEqual(me.users.map(u => u.name).sort(), ['Ann', 'Ben', 'Dana Lee']);
  assert.deepStrictEqual([me.browsable, me.elsewhere, me.groups, me.guest], [[], [], [], true]);
  assert.ok(!/example\.com/.test(JSON.stringify(me).replace(/https:\/\/[a-z]+\.example\.com/g, '')));
  const forBen = (await ben.call('GET', '/me')).body, forEve = (await eve.call('GET', '/me')).body;
  assert.deepStrictEqual(forBen.guests.map(u => [u.name, u.email, u.near]), [['Dana Lee', 'dana@client.test', true]]);
  assert.ok(![...forBen.users, ...forBen.directory].some(u => Number(u.id) === id));
  assert.deepStrictEqual(forEve.guests, []);

  assert.ok((await g('GET', `/channels/${deal.id}/messages`)).body.some(m => Number(m.id) === Number(old.id)));
  for (const [m, route, body] of [
    ['GET', `/channels/${secret.id}/messages`], ['POST', `/channels/${secret.id}/messages`, { body: 'hi' }], ['GET', `/channels/${open.id}/messages`], ['GET', `/channels/${secret.id}/pins`],
    ['GET', `/channels/${secret.id}/files`], ['GET', `/channels/${secret.id}/files/${FILE}`], ['POST', `/channels/${secret.id}/huddle`], ['POST', `/channels/${secret.id}/whiteboard`], ['GET', `/channels/${secret.id}/canvas/content`],
    ['POST', `/messages/${hidden.id}/reactions`, { emoji: '👍' }], ['PUT', `/messages/${hidden.id}/saved`], ['PATCH', `/messages/${old.id}`, { body: 'x' }], ['DELETE', `/messages/${old.id}`],
    ['POST', '/reminders', { messageId: hidden.id, at: new Date(Date.now() + 9e5) }], ['POST', `/channels/${open.id}/join`], ['POST', '/channels', { name: 'mine', workspaceId: ann.ws }],
    ['POST', '/dms', { userId: eve.id, workspaceId: ann.ws }], ['POST', '/dms', { userIds: [ben.id, eve.id], workspaceId: ann.ws }], ['GET', `/channels/${deal.id}/guests`], ['GET', '/ai'],
  ]) {
    const r = await g(m, route, body);
    assert.ok(r.status >= 400 && r.status < 500, `${m} ${route} gave ${r.status}`);
  }
  assert.strictEqual((await g('GET', '/search?q=zebra')).body.length, 0);
  assert.strictEqual((await g('GET', '/search?q=before')).body.length, 1);

  const sent = (await g('POST', `/channels/${deal.id}/messages`, { body: 'Hello from **outside** @Planner' })).body;
  await wait(300);
  assert.ok(ben.got('message.new').some(e => Number(e.message.id) === Number(sent.id)));
  assert.strictEqual((await g('PATCH', `/messages/${sent.id}`, { body: 'Hello' })).status, 200);
  assert.strictEqual((await g('POST', `/channels/${deal.id}/messages`, { body: 'x' }, { origin: 'https://evil.test' })).status, 403);
  assert.strictEqual((await ann.call('POST', `/channels/${other.id}/invite`, { userId: id })).status >= 400, true);
  await ann.call('POST', `/channels/${secret.id}/messages`, { body: 'x' });
  assert.ok(!live.got('message.new').some(e => Number(e.message.channel_id) !== Number(deal.id)));

  const huddle = (await g('POST', `/channels/${deal.id}/huddle`)).body;
  const [roomUrl, ticket] = huddle.url.split('#guest=');
  const room = roomUrl.split('/room/')[1];
  const svc = (route, body) => send('POST', `/api/svc/${route}`, body, { 'x-proxy-auth-secret': 'test' });
  const may = (await svc('huddles/access', { room, ticket })).body;
  assert.deepStrictEqual([may.ok, may.guest.name], [true, 'Dana Lee']);
  assert.match(may.guest.email, /^guest-[0-9a-f]{16}@guests\.invalid$/);
  assert.strictEqual((await svc('huddles/access', { room, ticket: `${ticket}x` })).body.ok, false);
  const elsewhere = (await ann.call('POST', `/channels/${other.id}/huddle`)).body;
  assert.ok(!elsewhere.url.includes('#'));
  assert.strictEqual((await svc('huddles/access', { room: elsewhere.url.split('/room/')[1], ticket })).body.ok, false);
  assert.deepStrictEqual((await svc('huddles/present', { rooms: [{ name: room, people: [may.guest.email] }] })).body.remove, []);

  const board = (await g('POST', `/channels/${deal.id}/whiteboard`)).body;
  const [boardUrl, pass] = board.url.split('#');
  assert.strictEqual(boardUrl, `https://whiteboard.example.com/guest/${BOARD}`);
  assert.deepStrictEqual((await svc('guests/access', { ticket: pass })).body, { ok: true, source: `chat:${deal.id}`, guest: { email: may.guest.email, name: 'Dana Lee' } });
  assert.strictEqual((await svc('guests/access', { ticket })).body.ok, false);
  assert.strictEqual((await send('POST', '/api/svc/guests/access', { ticket: pass })).status, 404);
  assert.strictEqual((await svc('huddles/access', { room, ticket: pass })).body.ok, false);
  const asBoard = JSON.parse(calls.findLast(c => c.to === 'POST /api/svc/boards').raw);
  assert.deepStrictEqual([asBoard.owner, asBoard.people.some(p => p.endsWith('guests.invalid'))], ['ann@example.com', false]);
  const canvas = (await g('GET', `/channels/${deal.id}/canvas/content`)).body;
  assert.deepStrictEqual([canvas.markdown, Object.keys(canvas).includes('url'), Object.keys(canvas).includes('markers')], ['The plan', false, false]);
  const page = calls.filter(c => c.to.includes('/api/svc/canvases') && c.raw.includes('guests.invalid')).at(-1);
  assert.ok(page, 'the canvas lists the guest');
  assert.ok(!(JSON.parse(page.raw).editors || []).some(e => String(e.email || e).endsWith('guests.invalid')));

  const dm = await g('POST', '/dms', { userId: ben.id, workspaceId: ann.ws });
  assert.strictEqual(dm.status, 200);
  assert.strictEqual((await g('POST', `/channels/${dm.body.id}/messages`, { body: 'psst' })).status, 200);
  assert.strictEqual((await eve.call('POST', '/dms', { userId: id, workspaceId: eve.ws })).status, 400);

  const again = (await invite(ann, other)).body;
  assert.deepStrictEqual([again.link, again.guest.id], [null, id]);
  await wait(200);
  assert.deepStrictEqual((await g('GET', '/me')).body.channels.filter(c => c.kind !== 'dm').map(c => c.name).sort(), ['deal', 'other']);

  const own = (await invite(eve, secret)).body;
  assert.notStrictEqual(own.guest.id, id);
  assert.strictEqual((await g('GET', `/channels/${secret.id}/messages`)).status, 403);

  assert.strictEqual((await ben.call('DELETE', `/channels/${deal.id}/guests/${id}`)).status, 403);
  await ann.call('PATCH', `/channels/${deal.id}/guests/${id}`, { endsAt: new Date(Date.now() + 1200).toISOString() });
  await wait(2600);
  assert.ok(live.got('channel.removed').some(e => e.channelId === Number(deal.id)));
  const after = (await g('GET', '/me')).body;
  assert.deepStrictEqual(after.channels.map(c => c.name), ['other']);
  assert.strictEqual((await g('GET', `/channels/${deal.id}/messages`)).status, 403);
  assert.strictEqual((await g('GET', `/channels/${dm.body.id}/messages`)).status, 403);
  assert.strictEqual((await svc('huddles/access', { room, ticket })).body.ok, false);
  assert.strictEqual((await svc('guests/access', { ticket: pass })).body.ok, false);
  assert.deepStrictEqual((await svc('huddles/present', { rooms: [{ name: room, people: [may.guest.email] }] })).body.remove, [{ room, identity: may.guest.email }]);
  assert.ok((await ben.call('GET', '/me')).body.guests.some(u => Number(u.id) === id && !u.near), 'their name stays on their messages');

  await ann.call('DELETE', `/channels/${other.id}/guests/${id}`);
  assert.strictEqual(await Promise.race([live.gone, wait(2000)]), 4401);
  assert.strictEqual((await g('GET', '/me')).status, 401);

  const back = (await invite(ann, deal)).body;
  assert.ok(back.link);
  const re = await send('POST', '/guest/api/join', { token: tokenOf(back) });
  const now = { cookie: re.cookie.split(';')[0] };
  assert.strictEqual((await send('POST', '/guest/api/signout', null, now)).status, 200);
  assert.strictEqual((await send('GET', '/guest/api/me', null, now)).status, 401);

  const fresh = (await ann.call('POST', `/channels/${deal.id}/guests/${back.guest.id}/link`)).body;
  const third = await send('POST', '/guest/api/join', { token: tokenOf(fresh) });
  const last = { cookie: third.cookie.split(';')[0] };
  assert.strictEqual((await send('POST', `/guest/api/channels/${deal.id}/leave`, null, last)).status, 200);
  assert.strictEqual((await send('GET', '/guest/api/me', null, last)).status, 401);
  assert.strictEqual((await db.q('SELECT count(*)::int AS n FROM workspace_members wm JOIN users u ON u.id = wm.user_id WHERE u.is_guest')).rows[0].n, 0);
  assert.strictEqual(calls.some(c => c.to.includes('planner')), false);
});
