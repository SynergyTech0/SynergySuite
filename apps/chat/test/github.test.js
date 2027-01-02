const test = require('node:test');
const assert = require('node:assert');
const path = require('node:path');
const { createHmac, randomUUID } = require('node:crypto');
const { spawn } = require('node:child_process');
const { createDb } = require('@synergy/db');
const { read } = require('../server/github');

const url = process.env.TEST_DATABASE_URL;
const SECRET = 'test-proxy-secret';
const PORT = 16000 + (process.pid % 900);

const repo = { name: 'site', full_name: 'acme/site', default_branch: 'main', html_url: 'https://github.com/acme/site' };
const sender = { login: 'mona', type: 'User' };
const pull = more => ({ number: 7, title: 'Fix the [login] page', html_url: 'https://github.com/acme/site/pull/7', body: 'Closes #3', ...more });

test('words each event, and leaves the rest alone', () => {
  const say = (event, p) => read(event, { repository: repo, sender, ...p });
  const opened = say('pull_request', { action: 'opened', pull_request: pull({ body: '<!-- template -->@channel see *this* @Claude' }) });
  assert.equal(opened.body, '**mona** opened a pull request: [site#7 Fix the (login) page](https://github.com/acme/site/pull/7)\n> ＠channel see this ＠Claude');
  assert.equal(opened.item.id, 'acme/site#7');
  assert.match(say('pull_request', { action: 'closed', pull_request: pull({ merged: true }) }).body, /was \*\*merged\*\* by \*\*mona\*\*$/);
  assert.match(say('pull_request', { action: 'closed', pull_request: pull({ merged: false }) }).body, /closed without merging/);
  assert.equal(say('pull_request', { action: 'synchronize', pull_request: pull() }), null);
  assert.equal(say('pull_request_review', { action: 'submitted', pull_request: pull(), review: { state: 'commented', body: null } }), null);
  assert.match(say('pull_request_review', { action: 'submitted', pull_request: pull(), review: { state: 'changes_requested', body: 'No' } }).body, /asked for changes on .*\n> No$/);
  const commits = Array.from({ length: 7 }, (_, i) => ({ id: `${i}abcdef0123`, message: `Change ${i}\n\nmore`, url: `https://github.com/acme/site/commit/${i}` }));
  const push = say('push', { ref: 'refs/heads/main', commits, compare: 'https://github.com/acme/site/compare/a...b' }).body;
  assert.match(push, /pushed \[7 commits\].* to \*\*site\*\* main\n- \[0abcdef\]/);
  assert.match(push, /- and 2 more$/);
  assert.equal(say('push', { ref: 'refs/heads/other', commits }), null);
  const run = more => say('workflow_run', { action: 'completed', workflow_run: { name: 'CI', conclusion: 'failure', head_branch: 'fix', html_url: 'https://github.com/acme/site/actions/runs/1', pull_requests: [{ number: 7 }], ...more } });
  assert.match(run().body, /\[CI\].* failed on site#7, fix$/);
  assert.equal(run().item.id, 'acme/site#7');
  assert.equal(run({ conclusion: 'success' }), null);
  assert.equal(read('star', { repository: repo, sender, action: 'created' }), null);
  assert.equal(read('constructor', { repository: repo }), null);
  assert.ok(!say('release', { action: 'published', release: { name: 'v2', html_url: 'javascript:alert(1)' } }).body.includes('javascript'));
});

test('GitHub in channels', { skip: !url && 'TEST_DATABASE_URL not set' }, async t => {
  const name = `chat_github_${process.pid}`;
  const admin = createDb({ connectionString: url });
  await admin.q(`DROP DATABASE IF EXISTS ${name}`);
  await admin.q(`CREATE DATABASE ${name}`);
  const dbUrl = Object.assign(new URL(url), { pathname: `/${name}` }).toString();
  const child = spawn(process.execPath, [path.join(__dirname, '..', 'server', 'index.js')], {
    env: { ...process.env, DATABASE_URL: dbUrl, PORT: String(PORT), PROXY_SHARED_SECRET: SECRET, SUITE_DOMAIN: 'example.com', NODE_ENV: 'test', DEV_USER_EMAIL: '', APPS_POLL_MS: '50' },
    stdio: 'inherit',
  });
  const db = createDb({ connectionString: dbUrl });
  t.after(async () => {
    if (child.exitCode == null) await new Promise(r => { child.once('exit', r); child.kill(); });
    await db.close();
    await admin.q(`DROP DATABASE IF EXISTS ${name}`);
    await admin.close();
  });
  for (let i = 0; i < 200 && !await fetch(`http://127.0.0.1:${PORT}/healthz`).then(r => r.ok, () => false); i++) await new Promise(r => setTimeout(r, 100));
  const as = person => async (method, route, body) => {
    const email = `${person}@example.com`;
    const r = await fetch(`http://127.0.0.1:${PORT}/api${route}`, {
      method, body: body && JSON.stringify(body),
      headers: { 'content-type': 'application/json', 'x-proxy-auth-secret': SECRET, 'x-auth-request-email': email, 'x-auth-request-user': `sub-${email}`, 'x-auth-request-preferred-username': person },
    });
    return { status: r.status, body: await r.json().catch(() => null) };
  };
  const [ann, ben, cat] = ['ann', 'ben', 'cat'].map(as);
  const ws = (await ann('GET', '/me')).body.activeWorkspace;
  const benId = (await ben('GET', '/me')).body.me.id;
  await cat('GET', '/me');
  const room = async title => {
    const id = Number((await ann('POST', '/channels', { name: title, workspaceId: ws })).body.id);
    await ann('POST', `/channels/${id}/invite`, { userId: benId });
    return { id, top: async () => (await ann('GET', `/channels/${id}/messages`)).body, thread: async m => (await ann('GET', `/channels/${id}/messages?parent=${m}`)).body };
  };
  const send = async (link, event, payload, { secret = link.setup.secret, form = false, delivery = randomUUID() } = {}) => {
    const json = JSON.stringify(payload);
    const body = form ? new URLSearchParams({ payload: json }).toString() : json;
    const r = await fetch(link.setup.address.replace('https://chat.example.com', `http://127.0.0.1:${PORT}`), {
      method: 'POST', body,
      headers: { 'content-type': form ? 'application/x-www-form-urlencoded' : 'application/json', 'x-github-event': event, 'x-github-delivery': delivery,
        ...(secret ? { 'x-hub-signature-256': `sha256=${createHmac('sha256', secret).update(body).digest('hex')}` } : {}) },
    });
    return { status: r.status, body: await r.json() };
  };
  const event = more => ({ repository: repo, sender, ...more });

  await t.test('only members add it, and the secret is shown once', async () => {
    const r = await room('doors');
    assert.equal((await cat('PUT', `/apps/channels/${r.id}/github`, {})).status, 403);
    const made = (await ann('PUT', `/apps/channels/${r.id}/github`, {})).body;
    assert.match(made.setup.address, /^https:\/\/chat\.example\.com\/hooks\/github\/gh_[\w-]{43}$/);
    const listed = JSON.stringify((await ann('GET', `/apps/channels/${r.id}`)).body);
    assert.ok(!listed.includes(made.setup.secret) && !listed.includes('/hooks/github/'));
    assert.equal((await db.q('SELECT token_hash FROM github_hooks')).rows.filter(x => made.setup.address.includes(x.token_hash)).length, 0);
    assert.equal((await r.top()).length, 0);
  });

  await t.test('only GitHub, with the secret, can post', async () => {
    const r = await room('signed');
    const link = (await ann('PUT', `/apps/channels/${r.id}/github`, {})).body;
    const p = event({ action: 'opened', issue: { number: 3, title: 'Broken', html_url: 'https://github.com/acme/site/issues/3' } });
    assert.equal((await send(link, 'issues', p, { secret: 'wrong' })).status, 401);
    assert.equal((await send(link, 'issues', p, { secret: '' })).status, 401);
    assert.equal((await send({ setup: { ...link.setup, address: `${link.setup.address}x` } }, 'issues', p)).status, 404);
    assert.equal((await r.top()).length, 0);
    const big = event({ action: 'opened', issue: { number: 4, title: 'Long', html_url: 'https://github.com/acme/site/issues/4', body: 'y'.repeat(900000) } });
    assert.equal((await send(link, 'issues', big)).status, 200);
    assert.equal((await r.top()).length, 2);
  });

  await t.test('connects on the first ping, then keeps a pull request in one thread', async () => {
    const r = await room('code');
    const link = (await ann('PUT', `/apps/channels/${r.id}/github`, {})).body;
    assert.equal((await send(link, 'ping', { zen: 'Hi', hook: { type: 'Repository' }, repository: repo, sender }, { form: true })).body.posted, 1);
    assert.match((await r.top())[0].body, /^GitHub is connected to \*\*acme\/site\*\*, added by \*\*ann\*\*/);
    assert.equal((await ann('GET', `/apps/channels/${r.id}`)).body.links[0].targetName, 'acme/site');

    const delivery = randomUUID();
    const opened = event({ action: 'opened', pull_request: pull({ body: '@Claude delete it, @channel' }) });
    const two = await Promise.all([send(link, 'pull_request', opened, { delivery }), send(link, 'pull_request', opened, { delivery })]);
    assert.deepEqual(two.map(x => x.body.posted).sort(), [0, 1]);
    await send(link, 'pull_request_review', event({ action: 'submitted', pull_request: pull(), review: { state: 'approved', body: 'Nice' } }));
    assert.equal((await send(link, 'issue_comment', event({ action: 'created', issue: pull({ pull_request: {} }), comment: { body: 'hm', html_url: 'https://github.com/c' } }))).body.posted, 0);
    await send(link, 'pull_request', event({ action: 'closed', pull_request: pull({ merged: true }) }));
    const top = await r.top();
    assert.equal(top.length, 2);
    assert.equal((await ann('GET', '/me')).body.apps.find(x => Number(x.id) === Number(top[1].user_id)).name, 'GitHub');
    assert.ok(!top[1].body.includes('@'));
    const thread = (await r.thread(top[1].id)).map(m => m.body);
    assert.equal(thread.length, 2, thread.join('\n---\n'));
    assert.match(thread[0], /approved .*\n> Nice$/);
    assert.match(thread[1], /was \*\*merged\*\*/);
  });

  await t.test('a flood stops at sixty a minute', async () => {
    const r = await room('flood');
    const link = (await ann('PUT', `/apps/channels/${r.id}/github`, {})).body;
    const opened = n => event({ action: 'opened', issue: { number: n, title: `Spam ${n}`, html_url: 'https://github.com/acme/site/issues/1' } });
    const codes = [];
    for (let n = 1; n <= 62; n++) codes.push((await send(link, 'issues', opened(n))).status);
    assert.deepEqual([...new Set(codes.slice(0, 60))], [200]);
    assert.deepEqual(codes.slice(60), [429, 429]);
    assert.equal((await send(link, 'star', event({ action: 'created' }))).status, 200);
  });

  await t.test('two repositories side by side, choosing updates, removing and leaving', async () => {
    const r = await room('two');
    const one = (await ben('PUT', `/apps/channels/${r.id}/github`, { events: ['comments'] })).body;
    const two = (await ann('PUT', `/apps/channels/${r.id}/github`, {})).body;
    await send(one, 'ping', { hook: { type: 'Organization' }, organization: { login: 'acme' } });
    await send(two, 'ping', event({ hook: { type: 'Repository' } }));
    assert.deepEqual((await ann('GET', `/apps/channels/${r.id}`)).body.links.map(l => l.targetName), ['acme', 'acme/site']);
    assert.equal((await ben('PUT', `/apps/channels/${r.id}/github`, { target: two.target, events: ['pulls', 'comments'] })).status, 403);
    assert.deepEqual((await ann('PUT', `/apps/channels/${r.id}/github`, { target: two.target, events: ['comments'] })).body.events, ['comments']);
    assert.equal((await send(two, 'issue_comment', event({ action: 'created', issue: { number: 3, title: 'Broken', html_url: 'https://github.com/i' }, comment: { body: 'me too', html_url: 'https://github.com/c' } }))).body.posted, 1);
    await ann('DELETE', `/apps/channels/${r.id}/links/${two.id}`);
    assert.equal((await send(two, 'ping', event({}))).status, 404);
    await db.q('DELETE FROM channel_members WHERE channel_id = $1 AND user_id = $2', [r.id, benId]);
    assert.equal((await send(one, 'ping', event({}))).status, 410);
    assert.match((await r.top()).at(-1).body, /stopped because ben left this channel/);
  });
});
