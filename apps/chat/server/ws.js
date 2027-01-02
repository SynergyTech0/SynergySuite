// WebSocket hub: tracks online users, broadcasts events to channel members.
const db = require('./db');

const clients = new Map(); // userId -> Set<ws>
const guests = new Set();

function onlineIds() {
  return [...clients.keys()];
}

function sendTo(userId, event) {
  const set = clients.get(userId);
  if (!set) return;
  const payload = JSON.stringify(event);
  for (const ws of set) {
    if (ws.readyState === 1) ws.send(payload);
  }
}

async function broadcastAbout(userId, event) {
  const id = Number(userId);
  const aboutGuest = guests.has(id);
  const near = aboutGuest || guests.size ? new Set(await db.companions(id)) : null;
  for (const to of [...clients.keys()]) {
    if (to === id || !(aboutGuest || guests.has(to)) || near.has(to)) sendTo(to, event);
  }
}

function close(userId) {
  for (const ws of clients.get(userId) || []) ws.close(4401, 'access ended');
}

async function broadcastChannel(channelId, event, exceptUserId) {
  const ids = await db.memberIds(channelId);
  for (const id of ids) {
    if (id === exceptUserId) continue;
    sendTo(id, event);
  }
}

function addClient(ws, user) {
  const id = Number(user.id);
  let set = clients.get(id);
  const firstConn = !set;
  if (!set) { set = new Set(); clients.set(id, set); }
  set.add(ws);
  if (user.is_guest) guests.add(id);

  const hello = online => { if (ws.readyState === 1) ws.send(JSON.stringify({ type: 'hello', userId: id, online })); };
  if (user.is_guest) db.companions(id).then(near => hello(onlineIds().filter(x => x === id || near.includes(x)))).catch(() => hello([id]));
  else hello(onlineIds());
  const presence = online => broadcastAbout(id, { type: 'presence', userId: id, online }).catch(e => console.error('[chat] presence', e.message));
  if (firstConn) presence(true);

  ws.on('message', async (raw) => {
    let msg;
    try { msg = JSON.parse(raw); } catch { return; }
    if (msg.type === 'typing' && msg.channelId) {
      if (await db.isMember(msg.channelId, id)) {
        broadcastChannel(Number(msg.channelId), {
          type: 'typing', channelId: Number(msg.channelId), userId: id,
        }, id);
      }
    } else if (msg.type === 'ping') {
      ws.send(JSON.stringify({ type: 'pong' }));
    }
  });

  ws.on('close', () => {
    set.delete(ws);
    if (set.size === 0) {
      clients.delete(id);
      presence(false).then(() => { if (!clients.has(id)) guests.delete(id); });
    }
  });
}

module.exports = { addClient, sendTo, broadcastChannel, broadcastAbout, close, onlineIds };
