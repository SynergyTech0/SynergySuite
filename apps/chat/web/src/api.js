// Dev-only per-tab impersonation: /?as=email adds an x-dev-user header to every
// request (the server ignores it unless DEV_USER_EMAIL is set).
const DEV_AS = new URLSearchParams(location.search).get('as');

export const GUEST = /^\/guest(\/|$)/.test(location.pathname);
const BASE = GUEST ? '/guest' : '';
const ended = () => { if (GUEST) window.dispatchEvent(new Event('guest-ended')); };

async function req(method, url, body) {
  const headers = {};
  if (body) headers['Content-Type'] = 'application/json';
  if (DEV_AS) headers['x-dev-user'] = DEV_AS;
  const res = await fetch(BASE + url, {
    method,
    headers,
    body: body ? JSON.stringify(body) : undefined,
    credentials: 'same-origin',
  });
  if (!res.ok) {
    if (res.status === 401) ended();
    let msg = res.statusText;
    let data = null;
    try { data = await res.json(); msg = data.error || msg; } catch {}
    // A data loss prevention refusal carries the decision, so the UI can explain it and,
    // for a warning, offer to send anyway with a reason.
    throw Object.assign(new Error(msg), { status: res.status, dlp: data?.dlp ?? null });
  }
  return res.json();
}

async function sendFile(url, file) {
  const headers = { 'Content-Type': 'application/octet-stream' };
  if (DEV_AS) headers['x-dev-user'] = DEV_AS;
  const res = await fetch(BASE + url, { method: 'POST', headers, body: file, credentials: 'same-origin' });
  if (!res.ok) {
    let msg = res.statusText;
    try { msg = (await res.json()).error || msg; } catch {}
    throw new Error(msg);
  }
  return res.json();
}

export const api = {
  me: ws => req('GET', '/api/me' + (ws ? `?ws=${ws}` : '')),
  createWorkspace: name => req('POST', '/api/workspaces', { name }),
  makeChannel: b => req('POST', '/api/channels', b),
  templates: ws => req('GET', `/api/templates?ws=${ws}`),
  templateFrom: id => req('GET', `/api/channels/${id}/template`),
  templateSave: (id, b) => req(id ? 'PUT' : 'POST', `/api/templates${id ? `/${id}` : ''}`, b),
  templateDelete: id => req('DELETE', `/api/templates/${id}`),
  joinChannel: id => req('POST', `/api/channels/${id}/join`),
  invite: (id, userId) => req('POST', `/api/channels/${id}/invite`, { userId }),
  guests: id => req('GET', `/api/channels/${id}/guests`),
  guestInvite: (id, b) => req('POST', `/api/channels/${id}/guests`, b),
  guestLink: (id, guest) => req('POST', `/api/channels/${id}/guests/${guest}/link`),
  guestChange: (id, guest, b) => req('PATCH', `/api/channels/${id}/guests/${guest}`, b),
  guestRemove: (id, guest) => req('DELETE', `/api/channels/${id}/guests/${guest}`),
  invitation: token => req('POST', '/api/invitation', { token }),
  guestJoin: token => req('POST', '/api/join', { token }),
  guestSignOut: () => req('POST', '/api/signout'),
  canvasText: id => req('GET', `/api/channels/${id}/canvas/content`),
  leaveChannel: id => req('POST', `/api/channels/${id}/leave`),
  deleteChannel: id => req('DELETE', `/api/channels/${id}`),
  channelFiles: id => req('GET', `/api/channels/${id}/files`),
  openDm: (userId, workspaceId) => req('POST', '/api/dms', { userId, workspaceId }),
  openGroup: (userIds, workspaceId) => req('POST', '/api/dms', { userIds, workspaceId }),
  channelMine: (id, b) => req('PATCH', `/api/channels/${id}/mine`, b),
  archive: (id, on) => req('POST', `/api/channels/${id}/${on ? 'archive' : 'unarchive'}`),
  pins: id => req('GET', `/api/channels/${id}/pins`),
  pin: (id, on) => req(on ? 'PUT' : 'DELETE', `/api/messages/${id}/pin`),
  save: (id, on) => req(on ? 'PUT' : 'DELETE', `/api/messages/${id}/saved`),
  markUnread: (id, messageId) => req('POST', `/api/channels/${id}/unread`, { messageId }),
  later: () => req('GET', '/api/later'),
  remind: b => req('POST', '/api/reminders', b),
  reminderDone: id => req('DELETE', `/api/reminders/${id}`),
  schedule: (id, body, at, parentId, dlpOverride) => req('POST', `/api/channels/${id}/scheduled`, { body, at, parentId, dlpOverride }),
  scheduledCancel: id => req('DELETE', `/api/scheduled/${id}`),
  scheduledNow: id => req('POST', `/api/scheduled/${id}/send`),
  changeMe: b => req('PATCH', '/api/me', b),
  groupSave: (id, b) => req(id ? 'PUT' : 'POST', `/api/groups${id ? `/${id}` : ''}`, b),
  groupDelete: id => req('DELETE', `/api/groups/${id}`),
  emojiRemove: id => req('DELETE', `/api/emoji/${id}`),
  emojiUrl: id => `${BASE}/api/emoji/${id}${DEV_AS ? `?as=${encodeURIComponent(DEV_AS)}` : ''}`,
  emojiAdd: (ws, name, file) => sendFile(`/api/emoji?ws=${ws}&name=${encodeURIComponent(name)}`, file),
  messages: (id, opts = {}) => {
    const p = new URLSearchParams();
    if (opts.before) p.set('before', opts.before);
    if (opts.parent) p.set('parent', opts.parent);
    return req('GET', `/api/channels/${id}/messages?${p}`);
  },
  send: (id, body, parentId, dlpOverride) => req('POST', `/api/channels/${id}/messages`, { body, parentId, dlpOverride }),
  edit: (id, body, dlpOverride) => req('PATCH', `/api/messages/${id}`, { body, dlpOverride }),
  remove: id => req('DELETE', `/api/messages/${id}`),
  react: (id, emoji) => req('POST', `/api/messages/${id}/reactions`, { emoji }),
  whiteboard: id => req('POST', `/api/channels/${id}/whiteboard`),
  canvas: id => req('GET', `/api/channels/${id}/canvas`),
  canvasEdit: (id, edit) => req('PATCH', `/api/channels/${id}/canvas`, { edit }),
  huddle: id => req('POST', `/api/channels/${id}/huddle`),
  huddles: ws => req('GET', `/api/huddles${ws ? `?ws=${ws}` : ''}`),
  huddleInvite: (id, userIds) => req('POST', `/api/huddles/${id}/invite`, { userIds }),
  markRead: (id, lastMessageId) => req('POST', `/api/channels/${id}/read`, { lastMessageId }),
  search: (q, ws) => req('GET', `/api/search?q=${encodeURIComponent(q)}${ws ? `&ws=${ws}` : ''}`),
  ai: () => req('GET', '/api/ai'),
  aiAsk: (question, ws) => req('POST', '/api/ai/ask', { question, ws }),
  aiCatchUp: (id, after) => req('POST', `/api/ai/channels/${id}/catchup`, { after }),
  aiThread: id => req('POST', `/api/ai/messages/${id}/summary`, {}),
  plannerBoards: () => req('GET', '/api/planner/boards'),
  plannerLists: boardId => req('GET', `/api/planner/boards/${boardId}/lists`),
  plannerCard: cardId => req('GET', `/api/planner/cards/${cardId}`),
  plannerOptions: (cardId, channel) => req('GET', `/api/planner/cards/${cardId}/options?channel=${channel}`),
  plannerChange: (cardId, b) => req('PATCH', `/api/planner/cards/${cardId}`, b),
  plannerHandoff: (cardId, b) => req('POST', `/api/planner/cards/${cardId}/handoff`, b),
  plannerDm: () => req('POST', '/api/planner/dm'),
  plannerLinks: id => req('GET', `/api/planner/channels/${id}`),
  plannerConnect: (id, boardId, events) => req('PUT', `/api/planner/channels/${id}/boards/${boardId}`, { events }),
  plannerDisconnect: (id, boardId) => req('DELETE', `/api/planner/channels/${id}/boards/${boardId}`),
  hooks: id => req('GET', `/api/hooks/channels/${id}`),
  hookAdd: (id, b) => req('POST', `/api/hooks/channels/${id}`, b),
  hookChange: (id, hook, b) => req('PATCH', `/api/hooks/channels/${id}/${hook}`, b),
  hookAddress: (id, hook) => req('POST', `/api/hooks/channels/${id}/${hook}/address`),
  hookRemove: (id, hook) => req('DELETE', `/api/hooks/channels/${id}/${hook}`),
  channelApps: id => req('GET', `/api/apps/channels/${id}`),
  channelAppAdd: (id, app, b) => req('PUT', `/api/apps/channels/${id}/${app}`, b),
  channelAppRemove: (id, link) => req('DELETE', `/api/apps/channels/${id}/links/${link}`),
  appTargets: app => req('GET', `/api/apps/${app}/targets`),
  appItem: message => req('GET', `/api/apps/messages/${message}`),
  appItemChange: (message, action, value) => req('PATCH', `/api/apps/messages/${message}`, { action, value }),
  appItemReply: (message, body, email) => req('POST', `/api/apps/messages/${message}/reply`, { body, email }),
  plannerCreate: (id, card) => req('POST', `/api/planner/channels/${id}/cards`, card),
  fileUrl: (id, file) => `${BASE}/api/channels/${id}/files/${file}${DEV_AS ? `?as=${encodeURIComponent(DEV_AS)}` : ''}`,
  upload: (id, file) => sendFile(`/api/channels/${id}/files?name=${encodeURIComponent(file.name)}`, file),
};

export function connectWs(onEvent, onStatus) {
  let ws = null;
  let closed = false;
  let retry = 500;

  function open() {
    const proto = location.protocol === 'https:' ? 'wss' : 'ws';
    ws = new WebSocket(`${proto}://${location.host}${BASE}/ws${location.search}`);
    ws.onopen = () => { retry = 500; onStatus?.(true); };
    ws.onmessage = e => {
      try { onEvent(JSON.parse(e.data)); } catch {}
    };
    ws.onclose = e => {
      onStatus?.(false);
      if (e.code === 4401) { closed = true; ended(); }
      if (!closed) setTimeout(open, retry = Math.min(retry * 2, 8000));
    };
    ws.onerror = () => ws.close();
  }
  open();

  const ping = setInterval(() => {
    if (ws?.readyState === 1) ws.send(JSON.stringify({ type: 'ping' }));
  }, 25000);

  return {
    typing: channelId => {
      if (ws?.readyState === 1) ws.send(JSON.stringify({ type: 'typing', channelId }));
    },
    close: () => { closed = true; clearInterval(ping); ws?.close(); },
  };
}
