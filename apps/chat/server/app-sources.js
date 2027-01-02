const { createHash } = require('node:crypto');
const db = require('./db');
const { appUrl, getApp } = require('@synergy/config');
const { plain, link, fail } = require('./planner');

const ZONE = process.env.CHAT_TIMEZONE || process.env.TZ || 'UTC';
const DAY = 86400000;
const KEPT = 1000;
const SHOWN = 5;

function internalUrl(app, env = process.env) {
  const u = env[`${app.toUpperCase()}_INTERNAL_URL`] || `http://${env.NODE_ENV === 'production' ? app : 'localhost'}:${getApp(app).port}`;
  return u.replace(/\/+$/, '');
}

function caller(app, name) {
  return async (who, method, path, body) => {
    const headers = {
      'x-auth-request-email': who.email,
      'x-auth-request-preferred-username': who.name,
      'x-auth-request-user': who.subject || who.email,
    };
    if (process.env.PROXY_SHARED_SECRET) headers['x-proxy-auth-secret'] = process.env.PROXY_SHARED_SECRET;
    if (body) headers['content-type'] = 'application/json';
    let res;
    try {
      res = await fetch(`${internalUrl(app)}${path}`, {
        method, headers, body: body && JSON.stringify(body), redirect: 'manual', signal: AbortSignal.timeout(10000),
      });
    } catch {
      throw fail(502, `${name} didn’t answer. Try again in a moment.`);
    }
    const data = await res.json().catch(() => null);
    if (res.ok && data !== null) return data;
    if ([400, 403, 404, 409].includes(res.status)) throw fail(res.status, plain(data?.error, 300) || `${name} doesn’t allow that.`);
    throw fail(res.status === 401 ? 403 : 502, `${name} answered ${res.status}.`);
  };
}

const short = s => createHash('sha256').update(String(s ?? '')).digest('hex').slice(0, 10);
const words = s => { const t = plain(s, 60).replace(/_/g, ' '); return t.charAt(0).toUpperCase() + t.slice(1); };
const quote = s => { const t = plain(s, 240); return t ? `\n> ${t}` : ''; };
const keep = (old, now) => Object.fromEntries([...Object.entries(now), ...Object.entries(old).filter(([id]) => !(id in now))].slice(0, Math.max(KEPT, Object.keys(now).length)));
const isNew = (at, since) => new Date(at).getTime() > new Date(since).getTime();
const list = (items, more) => [...items.slice(0, SHOWN).map(i => `- ${i}`), items.length > SHOWN ? more : ''].filter(Boolean).join('\n');

async function personName(email) {
  if (!email) return '';
  const row = (await db.q('SELECT name FROM users WHERE lower(email) = lower($1)', [email])).rows[0];
  return plain(row?.name || String(email).split('@')[0], 80);
}

// ---- Desk ----
const desk = caller('desk', 'Desk');
const TICKET_STATUS = ['open', 'pending', 'solved', 'closed'];
const ticketLink = t => link([plain(t.number), plain(t.subject, 120)].filter(Boolean).join(' '), `${appUrl('desk')}/?ticket=${t.id}`);
const ticketState = t => [t.status, t.assignee || '', t.messageCount, short(t.preview)];
const ticketLine = async t => `${ticketLink(t)}: ${t.status}, ${await personName(t.assignee) || 'nobody assigned'}`;

async function assertFullAgent(who) {
  const me = await desk(who, 'GET', '/api/me');
  if (!me.role || me.scope !== 'all') throw fail(403, 'Only a Desk agent who can see every ticket can add Desk here. A Desk admin can change that.');
}

const DESK = {
  name: 'Desk', color: '#b45309', every: 15000,
  about: 'New tickets and customer replies. Answer or assign them from here.',
  hint: '“@Desk” lists open tickets, and “@Desk printer” finds one.',
  events: [['created', 'New tickets'], ['replies', 'Customer replies'], ['status', 'Status changes'], ['assigned', 'Assignments']],
  defaults: ['created', 'replies', 'status', 'assigned'],
  async connect(who) {
    await assertFullAgent(who);
    const { tickets } = await desk(who, 'GET', '/api/tickets?view=all');
    return { state: { tickets: Object.fromEntries(tickets.map(t => [t.id, ticketState(t)])) } };
  },
  async poll(who, l) {
    const { tickets } = await desk(who, 'GET', '/api/tickets?view=all');
    const old = l.state.tickets || {};
    const out = [];
    for (const t of [...tickets].reverse()) {
      const was = old[t.id];
      const item = { kind: 'ticket', id: String(t.id) };
      const from = `**${plain(t.requesterName, 80) || plain(t.requesterEmail, 80)}**`;
      if (!was) {
        if (isNew(t.createdAt, l.since)) {
          const rush = ['high', 'urgent'].includes(t.priority) ? ` (${t.priority})` : '';
          out.push({ event: 'created', item, body: `New ticket from ${from}${rush}: ${ticketLink(t)}${quote(t.preview)}` });
        }
        continue;
      }
      const now = ticketState(t);
      if (t.lastDirection === 'inbound' && now[2] > was[2] && now[3] !== was[3]) {
        out.push({ event: 'replies', item, thread: true, body: `${from} replied on ${ticketLink(t)}${quote(t.preview)}` });
      }
      if (now[0] !== was[0]) out.push({ event: 'status', item, thread: true, body: `${ticketLink(t)} is now **${plain(t.status)}**` });
      if (now[1] !== was[1]) {
        out.push({ event: 'assigned', item, thread: true, body: t.assignee ? `${ticketLink(t)} was given to **${await personName(t.assignee)}**` : `${ticketLink(t)} has nobody assigned now` });
      }
    }
    return { state: { tickets: keep(old, Object.fromEntries(tickets.map(t => [t.id, ticketState(t)]))) }, out };
  },
  patch(state, item, fresh) { state.tickets = { ...state.tickets, [item.id]: ticketState(fresh) }; },
  load: (who, item) => desk(who, 'GET', `/api/tickets/${encodeURIComponent(item.id)}`),
  async view(who, item, t) {
    const me = await desk(who, 'GET', '/api/me');
    const actions = [];
    if (me.role) {
      const emails = await desk(who, 'GET', '/api/assignees');
      const people = await Promise.all(emails.map(async e => ({ value: e, label: e === who.email.toLowerCase() ? `${await personName(e)} (you)` : await personName(e) })));
      actions.push(
        { id: 'assignee', label: 'Assign', pick: 'Assign to', value: t.assignee || '', options: [{ value: '', label: 'Nobody' }, ...people] },
        { id: 'status', label: 'Status', pick: 'Set to', value: t.status, options: TICKET_STATUS.map(s => ({ value: s, label: words(s) })) });
    }
    return {
      top: [plain(t.number), 'Desk'], title: plain(t.subject, 200), url: `${appUrl('desk')}/?ticket=${t.id}`,
      state: words(t.status), tone: ['solved', 'closed'].includes(t.status) ? 'good' : t.priority === 'urgent' ? 'bad' : '',
      facts: [plain(t.requesterName || t.requesterEmail, 80), await personName(t.assignee) || 'Nobody assigned', t.priority !== 'normal' && `${words(t.priority)} priority`].filter(Boolean),
      actions, reply: me.role ? { to: plain(t.requesterName || t.requesterEmail, 80) } : null,
    };
  },
  async act(who, item, action, value) {
    if (action !== 'status' && action !== 'assignee') throw fail(400, 'Desk doesn’t allow that.');
    const t = await desk(who, 'PATCH', `/api/tickets/${encodeURIComponent(item.id)}`, { [action]: value });
    return action === 'status' ? `set ${ticketLink(t)} to **${plain(t.status)}**`
      : t.assignee ? `gave ${ticketLink(t)} to **${await personName(t.assignee)}**` : `unassigned ${ticketLink(t)}`;
  },
  async reply(who, item, body, email) {
    const r = await desk(who, 'POST', `/api/tickets/${encodeURIComponent(item.id)}/reply`, { body, internal: !email });
    if (!email) return { said: `added a staff note${quote(body)}` };
    return r.emailed ? { said: `emailed the customer${quote(body)}` }
      : { said: `answered the customer${quote(body)}`, warning: `Saved on the ticket, but not emailed${r.reason ? `: ${plain(r.reason)}` : ''}.` };
  },
  async ask(who, text) {
    const q = text && !/^(open|tickets|open tickets)$/i.test(text) ? text : '';
    const { tickets } = await desk(who, 'GET', q ? `/api/tickets?view=all&q=${encodeURIComponent(q)}` : '/api/tickets?view=open');
    if (!tickets.length) return { body: q ? `I can’t find a ticket for “${plain(q, 100)}”.` : 'No open tickets.' };
    const exact = tickets.filter(t => String(t.number).toLowerCase() === q.toLowerCase());
    const hits = exact.length ? exact : tickets;
    if (hits.length === 1) return { body: await ticketLine(hits[0]), item: { kind: 'ticket', id: String(hits[0].id) } };
    const lines = await Promise.all(hits.slice(0, SHOWN + 1).map(ticketLine));
    return { body: `**${hits.length}${hits.length >= 300 ? '+' : ''} ${q ? 'tickets match' : 'open tickets'}**\n${list(lines, `- and ${hits.length - SHOWN} more in ${link('Desk', appUrl('desk'))}`)}` };
  },
};

// ---- CRM ----
const crm = caller('crm', 'CRM');
const LEAD_STATUS = ['new', 'working', 'nurturing', 'qualified', 'unqualified'];
const DEAL_STAGE = ['prospecting', 'qualification', 'proposal', 'negotiation', 'closed_won', 'closed_lost'];
const CRM_KINDS = {
  lead: { path: 'leads', label: 'Lead' }, opportunity: { path: 'opportunities', label: 'Deal' },
  account: { path: 'accounts', label: 'Account' }, contact: { path: 'contacts', label: 'Contact' },
};
const crmUrl = (kind, id) => `${appUrl('crm')}/#/${CRM_KINDS[kind].path}/${id}`;
const crmPath = item => {
  if (!Object.hasOwn(CRM_KINDS, item.kind)) throw fail(404, 'That isn’t in CRM any more.');
  return `/api/${CRM_KINDS[item.kind].path}/${encodeURIComponent(item.id)}`;
};
const money = v => v == null || v === '' ? '' : Number(v).toLocaleString('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 2 }).replace(/\.00$/, '');
const leadLink = l => link([plain(l.name, 80), plain(l.company, 80)].filter(Boolean).join(', '), crmUrl('lead', l.id));
const dealLink = d => link(plain(d.name, 120), crmUrl('opportunity', d.id));
const CRM = {
  name: 'CRM', color: '#1d4ed8', every: 60000,
  about: 'New leads and deal changes. Look up a customer from here.',
  hint: '“@CRM Acme” looks up a customer, lead or deal.',
  events: [['leads', 'New leads'], ['lead_status', 'Lead status changes'], ['deals', 'New deals'], ['stages', 'Deals moving stage']],
  defaults: ['leads', 'deals', 'stages'],
  async read(who) {
    const [leads, deals] = await Promise.all([crm(who, 'GET', '/api/leads'), crm(who, 'GET', '/api/opportunities')]);
    return { leads, deals, state: { leads: Object.fromEntries(leads.map(l => [l.id, l.status])), deals: Object.fromEntries(deals.map(d => [d.id, d.stage])) } };
  },
  async connect(who) { return { state: (await this.read(who)).state }; },
  async poll(who, l) {
    const now = await this.read(who);
    const old = { leads: l.state.leads || {}, deals: l.state.deals || {} };
    const out = [];
    for (const d of [...now.leads].reverse()) {
      const item = { kind: 'lead', id: d.id };
      const was = old.leads[d.id];
      if (was === undefined) {
        if (isNew(d.createdAt, l.since)) out.push({ event: 'leads', item, body: `New lead: ${leadLink(d)}${d.source && d.source !== 'other' ? ` (${words(d.source).toLowerCase()})` : ''}` });
      } else if (was !== d.status) out.push({ event: 'lead_status', item, body: `Lead ${leadLink(d)} is now **${words(d.status).toLowerCase()}**` });
    }
    for (const d of now.deals) {
      const item = { kind: 'opportunity', id: d.id };
      const was = old.deals[d.id];
      const worth = money(d.amount) ? `, ${money(d.amount)}` : '';
      if (was === undefined) {
        if (isNew(d.createdAt, l.since)) out.push({ event: 'deals', item, body: `New deal with **${plain(d.accountName, 80)}**: ${dealLink(d)}${worth}` });
      } else if (was !== d.stage) {
        out.push({
          event: 'stages', item,
          body: d.stage === 'closed_won' ? `Deal **won**: ${dealLink(d)}${worth}` : d.stage === 'closed_lost' ? `Deal lost: ${dealLink(d)}${worth}`
            : `Deal ${dealLink(d)} moved from ${words(was)} to **${words(d.stage)}**`,
        });
      }
    }
    return { state: { leads: keep(old.leads, now.state.leads), deals: keep(old.deals, now.state.deals) }, out };
  },
  patch(state, item, fresh) {
    if (item.kind === 'lead') state.leads = { ...state.leads, [item.id]: fresh.status };
    if (item.kind === 'opportunity') state.deals = { ...state.deals, [item.id]: fresh.stage };
  },
  async load(who, item) {
    const r = await crm(who, 'GET', crmPath(item));
    return r[item.kind] || r;
  },
  async view(who, item, r) {
    const own = r.editable && r.status !== 'converted';
    const actions = [];
    if (own && item.kind === 'lead') actions.push({ id: 'status', label: 'Status', pick: 'Set to', value: r.status, options: LEAD_STATUS.map(s => ({ value: s, label: words(s) })) });
    if (own && item.kind === 'opportunity') actions.push({ id: 'stage', label: 'Move stage', pick: 'Move to', value: r.stage, options: DEAL_STAGE.map(s => ({ value: s, label: words(s) })) });
    const state = { lead: r.status, opportunity: r.stage, account: r.type }[item.kind];
    return {
      top: [CRM_KINDS[item.kind].label, 'CRM'], title: plain(r.name, 200), url: crmUrl(item.kind, item.id),
      state: state ? words(state) : '', tone: ['converted', 'qualified', 'closed_won', 'customer'].includes(state) ? 'good' : state === 'closed_lost' ? 'bad' : '',
      facts: [r.company, r.accountName, r.title, money(r.amount), r.email, r.phone, r.website, r.ownerName || await personName(r.owner)].map(f => plain(f, 120)).filter(Boolean),
      actions, reply: null,
    };
  },
  async act(who, item, action, value) {
    if (item.kind === 'lead' && action === 'status') {
      const l = await crm(who, 'PATCH', crmPath(item), { status: value });
      return `set lead ${leadLink(l)} to **${words(l.status).toLowerCase()}**`;
    }
    if (item.kind === 'opportunity' && action === 'stage') {
      const d = await crm(who, 'PATCH', `${crmPath(item)}/stage`, { stage: value });
      return `moved deal ${dealLink(d)} to **${words(d.stage)}**`;
    }
    throw fail(400, 'CRM doesn’t allow that.');
  },
  async ask(who, text) {
    if (!text) return { body: 'Who are you looking for? Try “@CRM” and a name, company or email address.' };
    const { results } = await crm(who, 'POST', '/api/search', { query: text, kinds: Object.keys(CRM_KINDS), limit: SHOWN + 1 });
    if (!results.length) return { body: `Nothing in CRM matches “${plain(text, 100)}”, or it isn’t shared with you.` };
    const line = r => `${CRM_KINDS[r.kind]?.label || 'Record'}: ${link(plain(r.title, 120) || 'Untitled', crmUrl(r.kind, r.id))}`;
    if (results.length === 1) return { body: line(results[0]), item: { kind: results[0].kind, id: results[0].id } };
    return { body: `**In CRM for “${plain(text, 100)}”**\n${list(results.map(line), `- and more in ${link('CRM', appUrl('crm'))}`)}` };
  },
};

// ---- Calendar ----
const calendar = caller('calendar', 'Calendar');
const dayOf = at => new Date(at).toLocaleDateString('en-CA', { timeZone: ZONE });
const clock = at => new Date(at).toLocaleTimeString('en-US', { timeZone: ZONE, hour: 'numeric', minute: '2-digit' });
const hourNow = () => Number(new Date().toLocaleString('en-US', { timeZone: ZONE, hour: 'numeric', hourCycle: 'h23' }));
const plusDays = (iso, n) => new Date(Date.parse(`${iso}T00:00:00Z`) + n * DAY).toISOString().slice(0, 10);
const longDay = iso => new Date(`${iso}T12:00:00Z`).toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric', timeZone: 'UTC' });
const onDay = (e, iso) => e.all_day
  ? new Date(e.start_at).toISOString().slice(0, 10) <= iso && iso < new Date(e.end_at).toISOString().slice(0, 10)
  : dayOf(e.start_at) === iso;
const eventUrl = e => `${appUrl('calendar')}/?event=${e.id}&at=${encodeURIComponent(new Date(e.start_at).toISOString())}`;
function where(e) {
  const place = String(e.location || '').trim();
  if (!place) return '';
  return /^https:\/\/[^\s()<>"]+$/.test(place) ? `, ${link('join', place)}` : `, ${plain(place, 100)}`;
}
const eventLine = e => `${e.all_day ? 'All day' : clock(e.start_at)}: ${link(plain(e.title, 120), eventUrl(e))}${where(e)}`;

async function eventsIn(who, target, from, to) {
  const rows = await calendar(who, 'GET', `/api/events?from=${encodeURIComponent(from.toISOString())}&to=${encodeURIComponent(to.toISOString())}`);
  return rows.filter(e => target === 'company' ? e.calendar === 'company'
    : target.startsWith('group:') ? e.calendar === 'group' && `group:${e.group_source}` === target
      : e.calendar === 'personal' && String(e.owner_email).toLowerCase() === who.email.toLowerCase());
}

async function dayPlan(who, targets, iso) {
  const from = new Date(Date.parse(`${iso}T00:00:00Z`) - DAY);
  const found = await Promise.all(targets.map(t => eventsIn(who, t, from, new Date(from.getTime() + 3 * DAY))));
  return found.flat().filter(e => onDay(e, iso)).sort((a, b) => b.all_day - a.all_day || new Date(a.start_at) - new Date(b.start_at));
}

const CALENDAR = {
  name: 'Calendar', color: '#7c3aed', every: 30000,
  about: 'The day’s meetings each morning, and a reminder before each one.',
  hint: '“@Calendar” lists today’s meetings, and “@Calendar tomorrow” lists the next day’s.',
  events: [['today', 'The day’s meetings, each morning'], ['reminders', 'Reminders before meetings']],
  defaults: ['today', 'reminders'],
  async targets(who, user) {
    const rows = await calendar(who, 'GET', '/api/calendars');
    return rows.map(c => c.id === 'personal' ? { id: `mine:${user.id}`, name: 'My calendar' } : { id: String(c.id), name: plain(c.name, 100) });
  },
  optionsOf(o = {}) {
    const minutes = [5, 10, 15, 30, 60].includes(Number(o.minutes)) ? Number(o.minutes) : 10;
    const hour = Number.isInteger(o.hour) && o.hour >= 5 && o.hour <= 11 ? o.hour : 8;
    return { minutes, hour };
  },
  async connect(who, target) {
    await eventsIn(who, target, new Date(), new Date(Date.now() + DAY));
    return { state: { day: '', reminded: {} } };
  },
  async poll(who, l) {
    const { minutes, hour } = this.optionsOf(l.options);
    const now = Date.now();
    const today = dayOf(now);
    const state = { day: l.state.day || '', reminded: { ...l.state.reminded } };
    const out = [];
    for (const [k, at] of Object.entries(state.reminded)) if (at < now - DAY) delete state.reminded[k];
    if (state.day !== today && hourNow() >= hour) {
      const plan = (await dayPlan(who, [l.target], today)).filter(e => e.all_day || new Date(e.end_at).getTime() > now);
      state.day = today;
      if (plan.length) out.push({ event: 'today', body: `**${longDay(today)}**\n${plan.slice(0, 20).map(e => `- ${eventLine(e)}`).join('\n')}${plan.length > 20 ? `\n- and ${plan.length - 20} more` : ''}` });
    }
    const soon = await eventsIn(who, l.target, new Date(now), new Date(now + minutes * 60000));
    for (const e of soon) {
      const at = new Date(e.start_at).getTime();
      const key = `${e.id}|${at}`;
      if (e.all_day || at <= now || at > now + minutes * 60000 || state.reminded[key]) continue;
      state.reminded[key] = at;
      const left = Math.max(1, Math.round((at - now) / 60000));
      out.push({ event: 'reminders', body: `In ${left} ${left === 1 ? 'minute' : 'minutes'}: ${link(plain(e.title, 120), eventUrl(e))} at ${clock(at)}${where(e)}` });
    }
    return { state, out };
  },
  async ask(who, text, links) {
    const iso = plusDays(dayOf(Date.now()), /\btomorrow\b/i.test(text) ? 1 : 0);
    const plan = [];
    for (const l of links) plan.push(...await dayPlan(l.who, [l.target], iso));
    const seen = new Set();
    const own = plan.filter(e => { const k = `${e.id}|${new Date(e.start_at).getTime()}`; return !seen.has(k) && seen.add(k); })
      .sort((a, b) => b.all_day - a.all_day || new Date(a.start_at) - new Date(b.start_at));
    if (!own.length) return { body: `No meetings on ${longDay(iso)}.` };
    return { body: `**${longDay(iso)}**\n${own.slice(0, 20).map(e => `- ${eventLine(e)}`).join('\n')}` };
  },
};

// ---- Status ----
const status = caller('status', 'Status');
const statusLink = name => link(plain(name, 120), appUrl('status'));
function lasted(ms) {
  const m = Math.max(1, Math.round(ms / 60000));
  if (m < 60) return `${m} ${m === 1 ? 'minute' : 'minutes'}`;
  const h = Math.round(m / 6) / 10;
  return h < 48 ? `${h} ${h === 1 ? 'hour' : 'hours'}` : `${Math.round(h / 24)} days`;
}
const why = m => plain(m.last_error, 160) || (m.last_status ? `it answered ${m.last_status}` : '');
const STATUS = {
  name: 'Status', color: '#be123c', every: 15000,
  about: 'An alert when something goes down, and when it’s back.',
  hint: '“@Status” says what’s up and what’s down.',
  events: [['down', 'Down and back up'], ['incidents', 'Incidents and updates']],
  defaults: ['down', 'incidents'],
  async read(who) {
    const [{ monitors }, { incidents }] = await Promise.all([status(who, 'GET', '/api/monitors?now=1'), status(who, 'GET', '/api/incidents')]);
    return { monitors: monitors.filter(m => m.active), incidents };
  },
  async connect(who) {
    const { monitors, incidents } = await this.read(who);
    const down = monitors.filter(m => m.up === false);
    return {
      state: {
        down: Object.fromEntries(down.map(m => [m.id, Date.now()])),
        incidents: Object.fromEntries(incidents.map(i => [i.id, `${i.status}|${i.updates?.length || 0}`])),
      },
      note: down.length ? `Down right now: ${down.slice(0, 10).map(m => statusLink(m.name)).join(', ')}.` : 'Everything is up right now.',
    };
  },
  async poll(who, l) {
    const { monitors, incidents } = await this.read(who);
    const down = {};
    const out = [];
    for (const m of monitors) {
      const since = l.state.down?.[m.id];
      const item = { kind: 'monitor', id: String(m.id) };
      if (m.up === false) {
        down[m.id] = since || Date.now();
        if (!since) out.push({ event: 'down', item, body: `🔴 ${statusLink(m.name)} is **down**${why(m) ? `: ${why(m)}` : ''}` });
      } else if (m.up === true && since) out.push({ event: 'down', item, body: `🟢 ${statusLink(m.name)} is **back up** after ${lasted(Date.now() - since)}` });
      else if (since) down[m.id] = since;
    }
    const seen = l.state.incidents || {};
    const now = {};
    for (const i of [...incidents].reverse()) {
      const key = `${i.status}|${i.updates?.length || 0}`;
      now[i.id] = key;
      if (seen[i.id] === key) continue;
      const item = { kind: 'incident', id: String(i.id) };
      if (seen[i.id] === undefined) {
        if (isNew(i.created_at, l.since)) out.push({ event: 'incidents', item, body: `Incident: ${statusLink(i.title)}, ${plain(i.status)}${quote(i.body)}` });
      } else {
        const last = [...(i.updates || [])].sort((a, b) => new Date(b.created_at) - new Date(a.created_at))[0];
        out.push({ event: 'incidents', item, thread: i.status !== 'resolved', body: `Incident ${statusLink(i.title)} is **${plain(i.status)}**${quote(last?.body)}` });
      }
    }
    return { state: { down, incidents: now }, out };
  },
  async ask(who) {
    const { monitors, incidents } = await this.read(who);
    const down = monitors.filter(m => m.up === false);
    const open = incidents.filter(i => i.status !== 'resolved');
    return {
      body: [
        !monitors.length ? 'Nothing is being watched in Status yet.' : down.length
          ? `🔴 **${down.length} of ${monitors.length} down**\n${list(down.map(m => `${statusLink(m.name)}${why(m) ? `: ${why(m)}` : ''}`), `- and ${down.length - SHOWN} more`)}`
          : `🟢 All ${monitors.length} up.`,
        open.length ? `**Open incidents**\n${list(open.map(i => `${statusLink(i.title)}, ${plain(i.status)}`), `- and ${open.length - SHOWN} more`)}` : '',
      ].filter(Boolean).join('\n'),
    };
  },
};

module.exports = { SOURCES: { desk: DESK, crm: CRM, calendar: CALENDAR, status: STATUS, github: require('./github').SOURCE }, internalUrl, lasted };
