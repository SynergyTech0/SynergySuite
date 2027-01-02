const test = require('node:test');
const assert = require('node:assert');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { once } = require('node:events');
const WebSocket = require('ws');
const { createDb } = require('@synergy/db');
const { readFilters } = require('../server/search');

const url = process.env.TEST_DATABASE_URL;
const PORT = 15000 + (process.pid % 900);
const SECRET = 'test-proxy-secret';
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');

test('search filters', () => {
  const r = readFilters('from:@ann in:#Ops "the door" has:file on:2027-01-02 https://x.y from:"Ben Ray"');
  assert.equal(r.text, '"the door" https://x.y');
  assert.deepEqual(r.filters.map(f => [f.key, f.value]), [['from', 'ann'], ['in', 'ops'], ['has', 'file'], ['on', '2027-01-02'], ['from', 'ben ray']]);
  assert.equal(r.filters[3].to.toISOString(), '2027-01-03T00:00:00.000Z');
  assert.deepEqual(readFilters('before:soon has:fun'), { text: 'before:soon has:fun', filters: [] });
});

test('everyday basics', { skip: !url && 'TEST_DATABASE_URL not set' }, async t => {
  const name = `chat_basics_${process.pid}_${Date.now()}`;
  const admin = createDb({ connectionString: url });
  await admin.q(`CREATE DATABASE ${name}`);
  const dbUrl = Object.assign(new URL(url), { pathname: `/${name}` }).toString();
  const db = createDb({ connectionString: dbUrl });
  const child = spawn(process.execPath, [path.join(__dirname, '..', 'server', 'index.js')], {
    env: { ...process.env, DATABASE_URL: dbUrl, PORT: String(PORT), PROXY_SHARED_SECRET: SECRET, SUITE_DOMAIN: 'example.com', NODE_ENV: 'test', DEV_USER_EMAIL: '', CHAT_TIMER_MS: '50' },
    stdio: 'inherit',
  });
  const sockets = [];
  t.after(async () => {
    sockets.forEach(s => s.terminate());
    if (child.exitCode == null) { const gone = once(child, 'exit'); child.kill(); await gone; }
    await db.close(); await admin.close();
  });
  const head = who => ({ 'x-auth-request-email': `${who}@example.com`, 'x-auth-request-user': `sub-${who}`, 'x-auth-request-preferred-username': { ann: 'Ann Lee', ben: 'Ben Ray', cat: 'Cat Fox' }[who], 'x-proxy-auth-secret': SECRET });
  const call = async (who, method, at, body, type = 'application/json') => {
    const r = await fetch(`http://127.0.0.1:${PORT}${at}`, { method, headers: { ...head(who), ...(body ? { 'content-type': type } : {}) }, body: body && (type === 'application/json' ? JSON.stringify(body) : body) });
    const raw = Buffer.from(await r.arrayBuffer());
    let json = null;
    try { json = JSON.parse(raw); } catch { json = null; }
    return { status: r.status, body: json, raw, type: r.headers.get('content-type') };
  };
  const ok = async (...a) => { const r = await call(...a); assert.equal(r.status, 200, `${a[1]} ${a[2]}: ${r.status} ${JSON.stringify(r.body)}`); return r.body; };
  const until = async (what, fn) => { for (let i = 0; i < 100; i++) { const v = await fn(); if (v) return v; await new Promise(r => setTimeout(r, 50)); } return assert.fail(`never: ${what}`); };
  await until('server up', () => fetch(`http://127.0.0.1:${PORT}/healthz`).then(r => r.ok, () => false));
  const ids = {};
  for (const who of ['ann', 'ben', 'cat']) ids[who] = Number((await ok(who, 'GET', '/api/me')).me.id);
  const ws = (await ok('ann', 'GET', '/api/me')).activeWorkspace;
  const listen = async who => {
    const s = new WebSocket(`ws://127.0.0.1:${PORT}/ws`, { headers: head(who) });
    const events = [];
    s.on('message', m => events.push(JSON.parse(m)));
    sockets.push(s);
    await once(s, 'open');
    return events;
  };
  const annHears = await listen('ann');
  const ops = Number((await ok('ann', 'POST', '/api/channels', { name: 'ops', workspaceId: ws })).id);
  await ok('ben', 'POST', `/api/channels/${ops}/join`);
  const mine = async (who, id) => (await ok(who, 'GET', `/api/me?ws=${ws}`)).channels.find(c => Number(c.id) === id);
  const say = (who, body, more) => ok(who, 'POST', `/api/channels/${ops}/messages`, { body, ...more });
  const latest = async () => Number((await db.q('SELECT max(id) AS id FROM messages')).rows[0].id);
  const soon = ms => new Date(Date.now() + ms).toISOString();

  await t.test('channel settings belong to one person', async () => {
    assert.equal((await mine('ann', ops)).notify, 'mentions');
    assert.deepEqual(await ok('ann', 'PATCH', `/api/channels/${ops}/mine`, { notify: 'off' }), { notify: 'off', starred: false });
    assert.deepEqual(await ok('ann', 'PATCH', `/api/channels/${ops}/mine`, { starred: true }), { notify: 'off', starred: true });
    assert.equal((await mine('ben', ops)).notify, 'mentions');
    assert.equal((await call('ann', 'PATCH', `/api/channels/${ops}/mine`, { notify: 'loud' })).status, 400);
    assert.equal((await call('cat', 'PATCH', `/api/channels/${ops}/mine`, { starred: true })).status, 403);
  });

  await t.test('pins and saved messages', async () => {
    const m = await say('ben', 'The door code changes on Monday');
    assert.equal(m.pinned, false);
    assert.equal((await ok('ann', 'PUT', `/api/messages/${m.id}/pin`)).pinned, true);
    const [pin] = await ok('ben', 'GET', `/api/channels/${ops}/pins`);
    assert.deepEqual([Number(pin.id), Number(pin.pinned_by)], [Number(m.id), ids.ann]);
    assert.equal((await call('cat', 'GET', `/api/channels/${ops}/pins`)).status, 403);
    assert.equal((await call('cat', 'PUT', `/api/messages/${m.id}/pin`)).status, 404);
    await ok('ann', 'PUT', `/api/messages/${m.id}/saved`);
    assert.equal((await call('cat', 'PUT', `/api/messages/${m.id}/saved`)).status, 404);
    assert.deepEqual((await ok('ann', 'GET', '/api/me')).saved, [Number(m.id)]);
    const later = await ok('ann', 'GET', '/api/later');
    assert.deepEqual([later.saved[0].messageId, later.saved[0].channelName, later.saved[0].author], [Number(m.id), 'ops', 'Ben Ray']);
    assert.equal((await ok('ben', 'GET', '/api/later')).saved.length, 0);
    await ok('ann', 'DELETE', `/api/messages/${m.id}/saved`);
    assert.equal((await ok('ann', 'DELETE', `/api/messages/${m.id}/pin`)).pinned, false);
    assert.equal((await ok('ann', 'GET', '/api/later')).saved.length, 0);
  });

  await t.test('mark as unread', async () => {
    const m = await say('ben', 'one');
    await say('ben', 'two');
    await ok('ann', 'POST', `/api/channels/${ops}/read`, { lastMessageId: await latest() });
    assert.equal((await mine('ann', ops)).unread, 0);
    assert.deepEqual(await ok('ann', 'POST', `/api/channels/${ops}/unread`, { messageId: Number(m.id) }), { unread: 2 });
    assert.equal((await mine('ann', ops)).unread, 2);
    assert.equal((await call('cat', 'POST', `/api/channels/${ops}/unread`, { messageId: Number(m.id) })).status, 404);
  });

  await t.test('teams can be mentioned', async () => {
    await ok('ann', 'POST', `/api/channels/${ops}/read`, { lastMessageId: await latest() });
    assert.equal((await call('ann', 'POST', '/api/groups', { workspaceId: ws, handle: 'here', memberIds: [ids.ann] })).status, 409);
    const g = await ok('ben', 'POST', '/api/groups', { workspaceId: ws, handle: '@sales', name: 'Sales', memberIds: [ids.ann, 9999] });
    assert.deepEqual(g.memberIds, [ids.ann]);
    assert.equal((await call('ben', 'POST', '/api/groups', { workspaceId: ws, handle: 'sales', memberIds: [ids.ann] })).status, 409);
    const me = await ok('ann', 'GET', '/api/me');
    assert.deepEqual(me.mentionNames, ['Ann Lee', 'channel', 'here', 'everyone', 'everybody', 'sales']);
    await say('ben', 'ask @salesforce');
    assert.equal((await mine('ann', ops)).has_mention, false);
    await say('ben', 'over to @sales, please');
    assert.equal((await mine('ann', ops)).has_mention, true);
    await ok('ann', 'POST', `/api/channels/${ops}/read`, { lastMessageId: await latest() });
    await say('ben', 'morning @everybody');
    assert.equal((await mine('ann', ops)).has_mention, true);
    assert.equal((await call('cat', 'DELETE', `/api/groups/${g.id}`)).status, 403);
    assert.equal((await ok('ann', 'PUT', `/api/groups/${g.id}`, { handle: 'sales-team', memberIds: [ids.ann, ids.ben] })).handle, 'sales-team');
    await ok('ann', 'DELETE', `/api/groups/${g.id}`);
    assert.deepEqual((await ok('ann', 'GET', '/api/me')).groups, []);
  });

  await t.test('status and do not disturb', async () => {
    const me = await ok('ben', 'PATCH', '/api/me', { status: { emoji: '📅', text: 'In a meeting', until: soon(60000) }, dndHours: { from: 1320, to: 420 }, dndUntil: soon(60000) });
    assert.deepEqual([me.status_text, me.dnd_from, me.dnd_to], ['In a meeting', 1320, 420]);
    const ben = (await ok('ann', 'GET', '/api/me')).users.find(u => Number(u.id) === ids.ben);
    assert.equal(ben.status_text, 'In a meeting');
    assert.ok(!('dnd_from' in ben));
    await until('ann hears the status', () => annHears.some(e => e.type === 'user.status' && e.status_text === 'In a meeting'));
    await ok('ben', 'PATCH', '/api/me', { status: { emoji: '📅', text: 'Old', until: '2020-01-01T00:00:00Z' }, dndHours: null, dndUntil: null });
    assert.equal((await ok('ann', 'GET', '/api/me')).users.find(u => Number(u.id) === ids.ben).status_text, '');
    assert.equal((await call('ben', 'PATCH', '/api/me', { dndHours: { from: 5, to: 5 } })).status, 400);
  });

  await t.test('group messages', async () => {
    const a = await ok('ann', 'POST', '/api/dms', { workspaceId: ws, userIds: [ids.ben, ids.cat] });
    const b = await ok('cat', 'POST', '/api/dms', { workspaceId: ws, userIds: [ids.ann, ids.ben, ids.cat] });
    assert.equal(a.id, b.id);
    const pair = await ok('ann', 'POST', '/api/dms', { workspaceId: ws, userId: ids.ben });
    assert.notEqual(pair.id, a.id);
    assert.equal(pair.dm_key, [ids.ann, ids.ben].sort((x, y) => x - y).join(':'));
    assert.equal((await mine('ben', Number(a.id))).member_count, 3);
    assert.equal((await call('ann', 'POST', '/api/dms', { workspaceId: ws, userIds: [ids.ben, 9999] })).status, 400);
    assert.equal((await call('ann', 'POST', '/api/dms', { workspaceId: ws, userIds: [] })).status, 400);
  });

  await t.test('reminders', async () => {
    const m = await say('ben', 'Send the invoice');
    assert.equal((await call('ann', 'POST', '/api/reminders', { messageId: Number(m.id), at: '2020-01-01T00:00:00Z' })).status, 400);
    assert.equal((await call('ann', 'POST', '/api/reminders', { at: soon(1000) })).status, 400);
    assert.equal((await call('cat', 'POST', '/api/reminders', { messageId: Number(m.id), at: soon(1000) })).status, 404);
    const r = await ok('ann', 'POST', '/api/reminders', { messageId: Number(m.id), at: soon(300) });
    const heard = await until('the reminder', () => annHears.find(e => e.type === 'reminder.due'));
    assert.deepEqual([heard.id, heard.message.id, heard.message.body], [r.id, Number(m.id), 'Send the invoice']);
    const later = await ok('ann', 'GET', '/api/later');
    assert.deepEqual([later.reminders[0].due, later.reminders[0].message.author], [true, 'Ben Ray']);
    await ok('ben', 'DELETE', `/api/reminders/${r.id}`);
    assert.equal((await ok('ann', 'GET', '/api/later')).reminders.length, 1);
    await ok('ann', 'DELETE', `/api/reminders/${r.id}`);
    assert.equal((await ok('ann', 'GET', '/api/later')).reminders.length, 0);
    await new Promise(x => setTimeout(x, 200));
    assert.equal(annHears.filter(e => e.type === 'reminder.due').length, 1);
  });

  const bodies = async () => (await ok('ann', 'GET', `/api/channels/${ops}/messages?limit=200`)).map(x => x.body);
  await t.test('scheduled messages', async () => {
    const at = `/api/channels/${ops}/scheduled`;
    assert.equal((await call('cat', 'POST', at, { body: 'hi', at: soon(1000) })).status, 403);
    await ok('ben', 'POST', at, { body: 'Good morning', at: soon(300) });
    assert.ok(!(await bodies()).includes('Good morning'));
    await until('the message is sent', async () => (await bodies()).includes('Good morning'));
    await until('it leaves the list', async () => !(await ok('ben', 'GET', '/api/later')).scheduled.length);
    await new Promise(x => setTimeout(x, 200));
    assert.equal((await bodies()).filter(b => b === 'Good morning').length, 1);
    const gone = await ok('ben', 'POST', at, { body: 'Never', at: soon(60000) });
    assert.equal((await call('ann', 'DELETE', `/api/scheduled/${gone.id}`)).status, 409);
    await ok('ben', 'DELETE', `/api/scheduled/${gone.id}`);
    const now = await ok('ben', 'POST', at, { body: 'Right now', at: soon(60000) });
    await ok('ben', 'POST', `/api/scheduled/${now.id}/send`);
    assert.ok((await bodies()).includes('Right now'));
    await ok('ben', 'POST', at, { body: 'After leaving', at: soon(400) });
    await ok('ben', 'POST', `/api/channels/${ops}/leave`);
    const failed = await until('it is kept with the reason', async () => (await ok('ben', 'GET', '/api/later')).scheduled.find(s => s.state === 'failed'));
    assert.equal(failed.problem, 'not a member');
    await ok('ben', 'DELETE', `/api/scheduled/${failed.id}`);
    await ok('ben', 'POST', `/api/channels/${ops}/join`);
  });

  await t.test('custom emoji', async () => {
    const at = `/api/emoji?ws=${ws}&name=`;
    assert.equal((await call('ann', 'POST', `${at}logo`, Buffer.from('<svg onload=alert(1)>'), 'application/octet-stream')).status, 400);
    assert.equal((await call('ann', 'POST', `${at}logo`, Buffer.alloc(200 * 1024), 'application/octet-stream')).status, 413);
    const [e] = await ok('ann', 'POST', `${at}logo`, PNG, 'application/octet-stream');
    const pic = await call('ben', 'GET', `/api/emoji/${e.id}`);
    assert.deepEqual([pic.type, pic.raw.equals(PNG)], ['image/png', true]);
    const m = await say('ben', 'nice');
    assert.equal((await ok('ann', 'POST', `/api/messages/${m.id}/reactions`, { emoji: ':logo:' })).reactions[0].emoji, ':logo:');
    assert.equal((await call('ben', 'DELETE', `/api/emoji/${e.id}`)).status, 403);
    await ok('ann', 'DELETE', `/api/emoji/${e.id}`);
    assert.deepEqual((await ok('ann', 'GET', '/api/me')).emoji, []);
  });

  await t.test('search filters find the right messages', async () => {
    await say('ann', 'The red door is fixed 100%');
    await say('ben', 'The red door squeaks https://example.com/a');
    const find = async q => (await ok('ann', 'GET', `/api/search?ws=${ws}&q=${encodeURIComponent(q)}`)).map(r => r.body);
    assert.deepEqual(await find('red door from:ben'), ['The red door squeaks https://example.com/a']);
    assert.deepEqual(await find('red from:me'), ['The red door is fixed 100%']);
    assert.deepEqual(await find('door in:#general'), []);
    assert.deepEqual(await find('has:link in:ops'), ['The red door squeaks https://example.com/a']);
    assert.deepEqual(await find('0%'), ['The red door is fixed 100%']);
    assert.deepEqual(await find('red door before:2020-01-01'), []);
    assert.equal((await find('red door after:2020-01-01')).length, 2);
  });

  await t.test('archived channels can be read, not changed', async () => {
    const m = await say('ben', 'last words');
    assert.equal((await call('ben', 'POST', `/api/channels/${ops}/archive`)).status, 403);
    await ok('ann', 'POST', `/api/channels/${ops}/archive`);
    const me = await ok('ben', 'GET', '/api/me');
    assert.ok(!me.channels.some(c => Number(c.id) === ops) && me.archived.some(c => Number(c.id) === ops));
    assert.ok(!(await ok('cat', 'GET', '/api/me')).browsable.some(c => Number(c.id) === ops));
    for (const [method, at, body] of [
      ['POST', `/api/channels/${ops}/messages`, { body: 'x' }], ['PATCH', `/api/messages/${m.id}`, { body: 'x' }], ['PUT', `/api/messages/${m.id}/pin`],
      ['POST', `/api/messages/${m.id}/reactions`, { emoji: '👍' }], ['POST', `/api/channels/${ops}/scheduled`, { body: 'x', at: soon(5000) }], ['POST', `/api/hooks/channels/${ops}`, { name: 'Bot' }],
    ]) assert.equal((await call('ben', method, at, body)).status, 409, `${method} ${at}`);
    assert.ok((await bodies()).includes('last words'));
    await ok('ann', 'POST', `/api/channels/${ops}/unarchive`);
    await say('ben', 'back again');
  });

  await t.test('#general stays, and other workspaces keep their settings', async () => {
    const other = await ok('ann', 'POST', '/api/workspaces', { name: 'Side project' });
    const made = (await ok('ann', 'GET', `/api/me?ws=${other.id}`)).channels.find(c => c.name === 'general');
    const refused = await call('ann', 'POST', `/api/channels/${made.id}/archive`);
    assert.equal(refused.status, 400);
    assert.match(refused.body.error, /#general/);
    await ok('ann', 'PATCH', `/api/channels/${made.id}/mine`, { notify: 'off' });
    const there = (await ok('ann', 'GET', `/api/me?ws=${ws}`)).elsewhere.find(c => Number(c.id) === Number(made.id));
    assert.equal(there.notify, 'off');
    assert.equal(Number(there.workspace_id), Number(other.id));
  });
});
