// A channel's whiteboard, in the suite's Whiteboard app. Chat knows who is in the channel, so it
// asks Whiteboard (server to server, with PROXY_SHARED_SECRET) for the channel's board and lists
// the members, who can then all draw on it. Asking again later brings in people who joined since.

const db = require('./db');
const hub = require('./ws');
const compliance = require('./compliance');

function whiteboardUrl(env = process.env) {
  const u = env.WHITEBOARD_INTERNAL_URL || (env.NODE_ENV === 'production' ? 'http://whiteboard:3750' : 'http://localhost:3750');
  return u.replace(/\/+$/, '');
}

function collabUrl(env = process.env) {
  const u = env.WHITEBOARD_COLLAB_INTERNAL_URL || (env.NODE_ENV === 'production' ? 'http://whiteboard-collab:3751' : 'http://localhost:3751');
  return u.replace(/\/+$/, '');
}

function boardTitle(channel) {
  if (channel.kind === 'dm') return 'Chat whiteboard';
  return `#${channel.name} whiteboard`;
}

async function channelBoard(channel, owner, people, { env = process.env, fetch: f = fetch } = {}) {
  let res;
  try {
    res = await f(`${whiteboardUrl(env)}/api/svc/boards`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...(env.PROXY_SHARED_SECRET ? { 'x-proxy-auth-secret': env.PROXY_SHARED_SECRET } : {}) },
      body: JSON.stringify({ source: `chat:${channel.id}`, title: boardTitle(channel), owner, people }),
      signal: AbortSignal.timeout(10000),
    });
  } catch {
    throw Object.assign(new Error('Could not reach Whiteboard'), { status: 502 });
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.url) throw Object.assign(new Error(data.error || `Whiteboard answered ${res.status}`), { status: 502 });
  return { id: data.id, url: data.url, created: !!data.created };
}

async function openBoard(channelId, user) {
  const ch = (await db.q(
    `SELECT c.id, c.kind, c.name, o.email AS creator FROM channels c
       LEFT JOIN channel_members cm ON cm.channel_id = c.id AND cm.user_id = c.created_by
       LEFT JOIN users o ON o.id = cm.user_id AND NOT o.is_guest WHERE c.id = $1`, [channelId])).rows[0];
  if (!ch) throw Object.assign(new Error('not found'), { status: 404 });
  await db.openChannel(channelId);
  const people = (await db.q(
    'SELECT u.email FROM channel_members cm JOIN users u ON u.id = cm.user_id AND NOT u.is_guest WHERE cm.channel_id = $1', [channelId])).rows.map(r => r.email);
  const stand = ch.creator || people.find(e => !e.endsWith('.invalid'));
  if (user.is_guest && !stand) throw Object.assign(new Error('Only people with an account can start a whiteboard here.'), { status: 403 });
  const owner = user.is_guest || (user.email.endsWith('.invalid') && ch.creator) ? stand : user.email;
  const board = await channelBoard(ch, owner, [...new Set(user.is_guest ? people : [...people, user.email])]);
  if (board.created) {
    const { rows } = await db.q('INSERT INTO messages (channel_id, user_id, body) VALUES ($1,$2,$3) RETURNING id',
      [channelId, user.id, `Started a whiteboard for everyone here: [Open the whiteboard](${board.url})`]);
    hub.broadcastChannel(Number(channelId), { type: 'message.new', message: await require('./api').messageRow(rows[0].id) });
  }
  return board;
}

const headerName = name => String(name || '').normalize('NFKD').replace(/[^\x20-\x7e]/g, '').trim() || 'Agent';

async function drawing(board, who, input, { env = process.env, fetch: f = fetch } = {}) {
  let res;
  try {
    res = await f(`${collabUrl(env)}/svc/boards/${board.id}/drawing`, {
      method: input ? 'POST' : 'GET',
      headers: {
        'content-type': 'application/json', 'x-auth-request-email': who.email, 'x-auth-request-preferred-username': headerName(who.name),
        ...(env.PROXY_SHARED_SECRET ? { 'x-proxy-auth-secret': env.PROXY_SHARED_SECRET } : {}),
      },
      body: input ? JSON.stringify(input) : undefined,
      signal: AbortSignal.timeout(20000),
    });
  } catch {
    throw Object.assign(new Error('Could not reach Whiteboard'), { status: 502 });
  }
  const data = await res.json().catch(() => null);
  if (!res.ok || !data) {
    throw Object.assign(new Error(data?.error || `Whiteboard answered ${res.status}`), { status: data?.error && res.status < 500 ? res.status : 502 });
  }
  return data;
}

function words(value) {
  if (typeof value === 'string') return [value];
  return value && typeof value === 'object' ? Object.values(value).flatMap(words) : [];
}

const checkDrawing = (user, channelId, input, override) =>
  compliance.checkMessageDlp(user, { channelId: Number(channelId), text: words(input).join('\n'), what: 'Whiteboard drawing', override });

const byAgents = view => ({ ...view, people: [], links: view.links.filter(l => l.area) });

module.exports = { channelBoard, whiteboardUrl, collabUrl, boardTitle, openBoard, drawing, words, checkDrawing, byAgents };
