const test = require('node:test');
const assert = require('node:assert');
const http = require('node:http');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { createDb } = require('@synergy/db');
const { internalUrl, lasted } = require('../server/app-sources');

const url = process.env.TEST_DATABASE_URL;
const SECRET = 'test-proxy-secret';
const PORT = 15000 + (process.pid % 900);

test('finds each app, and words how long it was down', () => {
  assert.equal(internalUrl('desk', { NODE_ENV: 'production' }), 'http://desk:3105');
  assert.equal(internalUrl('crm', {}), 'http://localhost:3095');
  assert.equal(internalUrl('status', { STATUS_INTERNAL_URL: 'http://x:1/' }), 'http://x:1');
  assert.deepEqual([20000, 60000 * 12, 3600000, 5400000, 86400000 * 3].map(lasted), ['1 minute', '12 minutes', '1 hour', '1.5 hours', '3 days']);
});

function fakeApps() {
  const now = () => new Date().toISOString();
  const s = {
    bad: 0, sent: [], calls: [], agents: { 'ann@example.com': 'all', 'ben@example.com': 'assigned' },
    tickets: [], leads: [], deals: [], events: [], monitors: [], incidents: [], crmOff: false, now,
  };
  s.ticket = t => {
    const row = {
      id: s.tickets.length + 1, number: `T-2027-000${s.tickets.length + 1}`, subject: 'Printer [broken]', requesterEmail: 'cust@client.example', requesterName: 'Cora',
      status: 'open', priority: 'normal', assignee: '', createdAt: now(), messageCount: 1, lastDirection: 'inbound', preview: 'It *smokes*', ...t,
    };
    s.tickets.unshift(row);
    return row;
  };
  const lead = id => s.leads.find(l => l.id === id);
  const routes = {
    desk: (who, at, u, body) => {
      const scope = s.agents[who];
      if (at === 'GET /api/me') return [200, { email: who, role: scope ? 'agent' : null, scope: scope || 'assigned' }];
      if (at === 'GET /api/assignees') return scope ? [200, Object.keys(s.agents)] : [403, { error: 'Agents only' }];
      if (at === 'GET /api/tickets') {
        const q = (u.searchParams.get('q') || '').toLowerCase();
        return [200, { tickets: s.tickets.filter(t => scope && (!q || `${t.number} ${t.subject}`.toLowerCase().includes(q)) && (u.searchParams.get('view') !== 'open' || t.status === 'open')) }];
      }
      const t = s.tickets.find(x => String(x.id) === u.pathname.split('/')[3]);
      if (!t || !scope) return [404, { error: 'That ticket doesn’t exist' }];
      if (at.startsWith('PATCH ')) Object.assign(t, body);
      if (at.startsWith('POST ')) {
        s.sent.push({ who, ...body });
        t.messageCount++;
        if (!body.internal) Object.assign(t, { status: 'pending', lastDirection: 'outbound', preview: body.body });
        return [200, { emailed: !body.internal }];
      }
      return [200, t];
    },
    crm: (who, at, u, body) => {
      if (s.crmOff) return [403, { error: 'No access' }];
      if (at === 'GET /api/leads') return [200, s.leads];
      if (at === 'GET /api/opportunities') return [200, s.deals];
      if (at === 'POST /api/search') {
        return [200, { results: [...s.leads.map(l => ({ id: l.id, kind: 'lead', title: l.name })), ...s.deals.map(d => ({ id: d.id, kind: 'opportunity', title: d.name }))]
          .filter(r => who !== 'cat@example.com' && r.title.toLowerCase().includes(body.query.toLowerCase())) }];
      }
      const id = u.pathname.split('/')[3];
      const row = lead(id) || s.deals.find(d => d.id === id);
      if (!row) return [404, { error: 'not found' }];
      if (at.startsWith('PATCH ')) Object.assign(row, body);
      return [200, row];
    },
    calendar: (who, at, u) => {
      if (at === 'GET /api/calendars') return [200, [{ id: 'personal', name: 'Personal' }, { id: 'company', name: 'Company' }]];
      const [from, to] = ['from', 'to'].map(k => new Date(u.searchParams.get(k)));
      return [200, s.events.filter(e => (e.calendar !== 'personal' || e.owner_email === who) && new Date(e.start_at) < to && new Date(e.end_at) > from)];
    },
    status: (who, at) => at === 'GET /api/monitors' ? [200, { monitors: s.monitors }] : [200, { incidents: s.incidents }],
  };
  s.server = http.createServer(async (req, res) => {
    let raw = '';
    for await (const c of req) raw += c;
    const [, app, ...rest] = req.url.split('/');
    const u = new URL(`/${rest.join('/')}`, 'http://x');
    const who = req.headers['x-auth-request-email'];
    if (req.headers['x-proxy-auth-secret'] !== SECRET || req.headers['x-auth-request-user'] !== `sub-${who}`) s.bad++;
    s.calls.push(`${app} ${who}`);
    const [code, v] = routes[app](who, `${req.method} ${u.pathname}`, u, raw ? JSON.parse(raw) : {});
    res.writeHead(code, { 'content-type': 'application/json' });
    res.end(JSON.stringify(v));
  });
  return s;
}

test('suite apps in channels', { skip: !url && 'TEST_DATABASE_URL not set' }, async t => {
  const name = `chat_apps_${process.pid}`;
  const admin = createDb({ connectionString: url });
  await admin.q(`DROP DATABASE IF EXISTS ${name}`);
  await admin.q(`CREATE DATABASE ${name}`);
  const dbUrl = Object.assign(new URL(url), { pathname: `/${name}` }).toString();
  const db = createDb({ connectionString: dbUrl });
  const f = fakeApps();
  await new Promise(r => f.server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${f.server.address().port}`;
  const child = spawn(process.execPath, [path.join(__dirname, '..', 'server', 'index.js')], {
    env: {
      ...process.env, DATABASE_URL: dbUrl, PORT: String(PORT), PROXY_SHARED_SECRET: SECRET, SUITE_DOMAIN: 'example.com', NODE_ENV: 'test', DEV_USER_EMAIL: '',
      APPS_POLL_MS: '50', CHAT_TIMEZONE: 'UTC', DESK_INTERNAL_URL: `${base}/desk`, CRM_INTERNAL_URL: `${base}/crm`, CALENDAR_INTERNAL_URL: `${base}/calendar`, STATUS_INTERNAL_URL: `${base}/status`,
    },
    stdio: 'inherit',
  });
  t.after(async () => {
    if (child.exitCode == null) await new Promise(r => { child.once('exit', r); child.kill(); });
    f.server.closeAllConnections(); f.server.close();
    await db.close();
    await admin.q(`DROP DATABASE IF EXISTS ${name}`);
    await admin.close();
  });
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const until = async (what, fn, tries = 80) => {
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
  const [ann, ben, cat, dan] = ['ann', 'ben', 'cat', 'dan'].map(as);
  const me = (await ann('GET', '/me')).body;
  const ids = { ben: (await ben('GET', '/me')).body.me.id, cat: (await cat('GET', '/me')).body.me.id };
  await dan('GET', '/me');
  const room = async title => {
    const id = Number((await ann('POST', '/channels', { name: title, workspaceId: me.activeWorkspace })).body.id);
    for (const userId of Object.values(ids)) await ann('POST', `/channels/${id}/invite`, { userId });
    return {
      id,
      top: async () => (await ann('GET', `/channels/${id}/messages`)).body,
      thread: async m => (await ann('GET', `/channels/${id}/messages?parent=${m}`)).body,
      said: (what, tries) => until(what, async () => (await ann('GET', `/channels/${id}/messages`)).body.find(m => m.body.includes(what)), tries),
      ask: async (who, body) => {
        const m = (await who('POST', `/channels/${id}/messages`, { body })).body;
        return until(`answer to ${body}`, async () => (await ann('GET', `/channels/${id}/messages?parent=${m.id}`)).body[0]);
      },
    };
  };

  await t.test('only channel members can add an app, and each app checks them', async () => {
    const r = await room('doors');
    assert.equal((await dan('GET', `/apps/channels/${r.id}`)).status, 403);
    assert.equal((await dan('PUT', `/apps/channels/${r.id}/status`, {})).status, 403);
    assert.equal((await ann('PUT', `/apps/channels/${r.id}/constructor`, {})).status, 404);
    assert.match((await ben('PUT', `/apps/channels/${r.id}/desk`, {})).body.error, /every ticket/);
    assert.equal((await cat('PUT', `/apps/channels/${r.id}/desk`, {})).status, 403);
    assert.match((await r.ask(ann, '@Desk')).body, /isn’t in this channel/);
    assert.deepEqual((await ann('GET', `/apps/channels/${r.id}`)).body.apps.map(a => a.id), ['desk', 'crm', 'calendar', 'status', 'github']);
  });

  await t.test('Desk: new tickets, replies in the thread, and acting from chat', async () => {
    const r = await room('help');
    f.ticket({ subject: 'Old one', createdAt: '2026-01-01T00:00:00Z' });
    assert.equal((await ann('PUT', `/apps/channels/${r.id}/desk`, {})).status, 200);
    const tk = f.ticket({ priority: 'urgent' });
    const notice = await r.said('New ticket from **Cora** (urgent)');
    assert.match(notice.body, /\[T-2027-0002 Printer \(broken\)\]\(https:\/\/desk\.example\.com\/\?ticket=2\)\n> It smokes/);
    assert.equal(notice.app_item.key, 'desk:ticket:2');
    Object.assign(tk, { messageCount: 2, preview: 'Still smoking' });
    await until('reply in thread', async () => (await r.thread(notice.id)).find(m => m.body.includes('> Still smoking')));

    const card = (await ann('GET', `/apps/messages/${notice.id}`)).body;
    assert.equal(card.title, 'Printer (broken)');
    assert.deepEqual(card.actions.map(a => a.id), ['assignee', 'status']);
    assert.equal((await cat('GET', `/apps/messages/${notice.id}`)).status, 404);
    assert.equal((await dan('GET', `/apps/messages/${notice.id}`)).status, 404);
    assert.equal((await ann('PATCH', `/apps/messages/${notice.id}`, { action: 'subject', value: 'x' })).status, 400);

    assert.equal((await ann('PATCH', `/apps/messages/${notice.id}`, { action: 'assignee', value: 'ben@example.com' })).body.facts[1], 'ben');
    assert.equal((await ann('POST', `/apps/messages/${notice.id}/reply`, { body: 'Check the fuse' })).status, 200);
    assert.deepEqual(f.sent, [{ who: 'ann@example.com', body: 'Check the fuse', internal: true }]);
    assert.equal(tk.status, 'open');
    assert.equal((await ann('POST', `/apps/messages/${notice.id}/reply`, { body: 'On our way', email: true })).body.state, 'Pending');
    assert.equal(f.sent[1].internal, false);
    await sleep(600);
    const said = (await r.thread(notice.id)).map(m => m.body);
    assert.equal(said.length, 4, said.join('\n---\n'));
    assert.match(said[1], /^\*\*ann\*\* gave .* to \*\*ben\*\*$/);
    assert.match(said[2], /^\*\*ann\*\* added a staff note\n> Check the fuse$/);
    assert.match(said[3], /^\*\*ann\*\* emailed the customer/);
    assert.equal((await r.top()).length, 2);

    const found = await r.ask(ann, '@Desk printer');
    assert.match(found.body, /T-2027-0002/);
    assert.equal(found.app_item.key, 'desk:ticket:2');
    assert.match((await r.ask(cat, '@desk printer')).body, /can’t find a ticket/);
  });

  await t.test('CRM: leads and deals, look-ups with the asker’s own access', async () => {
    const r = await room('sales');
    f.leads.push({ id: 'l0', name: 'Old', status: 'new', createdAt: '2026-01-01T00:00:00Z' });
    await ann('PUT', `/apps/channels/${r.id}/crm`, {});
    f.leads.unshift({ id: 'l1', name: 'Lea', company: 'Acme', source: 'web', status: 'new', createdAt: f.now(), editable: true });
    f.deals.push({ id: 'd1', name: 'Acme roof', accountName: 'Acme', amount: 12000, stage: 'proposal', createdAt: f.now(), editable: true });
    assert.match((await r.said('New lead')).body, /\[Lea, Acme\]\(https:\/\/crm\.example\.com\/#\/leads\/l1\) \(web\)/);
    const deal = await r.said('New deal');
    assert.match(deal.body, /\*\*Acme\*\*: \[Acme roof\]\(\S+\), \$12,000$/);
    assert.equal((await ann('PATCH', `/apps/messages/${deal.id}`, { action: 'stage', value: 'negotiation' })).body.state, 'Negotiation');
    f.deals[0].stage = 'closed_won';
    await r.said('Deal **won**');
    assert.equal((await r.top()).filter(m => m.body.includes('moved from')).length, 0);
    assert.equal((await r.ask(ben, '@CRM: lea')).app_item.key, 'crm:lead:l1');
    assert.match((await r.ask(cat, '@crm lea')).body, /Nothing in CRM matches/);
    const before = f.calls.filter(c => c === 'crm dan@example.com').length;
    assert.equal(before, 0);
    f.crmOff = true;
    await r.said('stopped because ann can no longer open it');
    f.crmOff = false;
  });

  await t.test('Status: down once, back once, incidents', async () => {
    const r = await room('ops');
    f.monitors.push({ id: '1', name: 'Site', active: true, up: true }, { id: '2', name: 'Mail', active: true, up: false, last_error: 'timeout' });
    await ann('PUT', `/apps/channels/${r.id}/status`, {});
    await r.said('Down right now: [Mail]');
    Object.assign(f.monitors[0], { up: false, last_status: 502 });
    await r.said('is **down**: it answered 502');
    f.monitors[0].up = null;
    await sleep(400);
    f.monitors[0].up = true;
    await r.said('is **back up** after 1 minute');
    f.incidents.push({ id: '9', title: 'Slow mail', body: 'Looking', status: 'investigating', updates: [], created_at: f.now() });
    await r.said('Incident: [Slow mail]');
    assert.equal((await r.top()).length, 4);
    assert.match((await r.ask(ben, '@Status')).body, /1 of 2 down[\s\S]*Mail[\s\S]*Open incidents[\s\S]*Slow mail/);
  });

  await t.test('Calendar: the day, reminders once, and whose calendar', async () => {
    const r = await room('team');
    const at = Date.now() + 6 * 60000;
    const ev = (o, start = at) => ({ id: o.title, calendar: 'company', start_at: new Date(start).toISOString(), end_at: new Date(start + 1800000).toISOString(), all_day: false, location: '', ...o });
    f.events.push(ev({ title: 'Standup', location: 'https://meet.example.com/abc' }), ev({ title: 'Secret', calendar: 'personal', owner_email: 'ann@example.com' }));
    const targets = (await ann('GET', '/apps/calendar/targets')).body;
    assert.deepEqual(targets.map(x => x.name), ['My calendar', 'Company']);
    assert.equal((await ben('PUT', `/apps/channels/${r.id}/calendar`, { target: targets[0].id })).status, 404);
    assert.equal((await ann('PUT', `/apps/channels/${r.id}/calendar`, { target: 'company' })).status, 200);
    const note = await r.said('[Standup]');
    await sleep(500);
    const mine = (await r.top()).filter(m => /^In \d/.test(m.body));
    assert.equal(mine.length, 1, note.body);
    assert.match(mine[0].body, /^In [56] minutes: \[Standup\]\(https:\/\/calendar\.example\.com\/\?event=Standup&at=\S+\) at .*\[join\]\(https:\/\/meet/);
    assert.ok(!(await r.top()).some(m => m.body.includes('Secret')));
    const day = (await r.ask(ben, `@Calendar ${new Date(at).getUTCDate() === new Date().getUTCDate() ? '' : 'tomorrow'}`)).body;
    assert.match(day, /Standup/);
    assert.doesNotMatch(day, /Secret/);
  });

  await t.test('choices are kept, removing stops it, and leaving pauses it', async () => {
    const r = await room('last');
    await ben('PUT', `/apps/channels/${r.id}/status`, { events: ['incidents'] });
    f.monitors[0].up = false;
    await sleep(500);
    assert.equal((await r.top()).length, 1);
    const [link] = (await ann('GET', `/apps/channels/${r.id}`)).body.links;
    assert.deepEqual(link.events, ['incidents']);
    await db.q('DELETE FROM channel_members WHERE channel_id = $1 AND user_id = $2', [r.id, ids.ben]);
    await r.said('stopped because ben left this channel');
    assert.equal((await ann('GET', `/apps/channels/${r.id}`)).body.links[0].paused, true);
    assert.equal((await ann('PUT', `/apps/channels/${r.id}/status`, { events: ['down'] })).body.paused, false);
    await ann('DELETE', `/apps/channels/${r.id}/links/${link.id}`);
    f.monitors[0].up = true;
    await sleep(500);
    assert.match((await r.top()).at(-1).body, /\*\*ann\*\* removed Status/);
    assert.equal(f.bad, 0);
  });

  await t.test('app names are kept for the apps', async () => {
    const r = await room('hooks');
    assert.equal((await ann('POST', `/hooks/channels/${r.id}`, { name: 'Desk' })).status, 409);
  });
});
