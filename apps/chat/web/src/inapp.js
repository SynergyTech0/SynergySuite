const APPS = {
  whiteboard: { port: 3750, title: 'Whiteboard', icon: 'board' },
  meet: { port: 3420, title: 'Meet', icon: 'video' },
  drive: { port: 3180, title: 'Files', icon: 'files' },
  office: { port: 3070, title: 'Document', icon: 'files' },
  social: { port: 3960, title: 'Social', icon: 'share' },
  loop: { port: 3770, title: 'Canvas', icon: 'canvas' },
};
const OFFICE_FILE = /\.(docx|xlsx|xlsm|pptx)$/i;
const UUID = /^[0-9a-f-]{36}$/i;
const SOCIAL_PUBLIC = /^\/(go|p|m)\//;
const CANVAS = /^\/canvas\/[0-9a-f-]{36}$/i;

export function suiteBase(id, loc = location) {
  if (loc.hostname === 'localhost' && APPS[id]) return `${loc.protocol}//localhost:${APPS[id].port}`;
  return `${loc.protocol}//${loc.host.replace(/^[^.]+/, id)}`;
}

export const bare = url => url.split('#')[0];

export function placeOf(href, name = '', loc = location) {
  let url;
  try { url = new URL(href); } catch { return null; }
  if (url.username || url.password) return null;
  const app = Object.keys(APPS).find(id => suiteBase(id, loc) === url.origin);
  if (!app || (app === 'loop' && !CANVAS.test(url.pathname)) || (app === 'social' && SOCIAL_PUBLIC.test(url.pathname))) return null;
  const label = name.trim();
  const file = app === 'drive' ? url.searchParams.get('preview') || '' : '';
  if (UUID.test(file) && OFFICE_FILE.test(label)) {
    const open = `${suiteBase('office', loc)}/open?drive=${file}`;
    return { key: open, app: 'office', call: false, title: label, icon: APPS.office.icon, url: open };
  }
  const call = app === 'meet' && url.pathname.startsWith('/room/');
  const key = app === 'drive' || app === 'meet' || app === 'social' ? app : app === 'loop' ? url.origin + url.pathname : bare(url.href);
  const title = call ? 'Huddle' : UUID.test(file) && label ? label : APPS[app].title;
  return { key, app, call, title, icon: call ? 'headphones' : APPS[app].icon, url: url.href };
}

export const framePermissions = app => [
  ...(app === 'meet' ? ['camera', 'microphone', 'display-capture', 'autoplay', 'encrypted-media', 'speaker-selection'] : []),
  'fullscreen', 'clipboard-read', 'clipboard-write',
].join('; ');

export const closed = { apps: [], shown: null, full: false };

export function inAppReducer(state, action) {
  switch (action.type) {
    case 'open': {
      const { place } = action;
      const had = state.apps.find(a => a.key === place.key);
      if (had?.call && !place.call) return { ...state, shown: had.key };
      return { ...state, shown: place.key, apps: had ? state.apps.map(a => (a.key === place.key && bare(a.url) !== bare(place.url) ? place : a)) : [...state.apps, place] };
    }
    case 'show': return state.apps.some(a => a.key === action.key) ? { ...state, shown: action.key } : state;
    case 'hide': return { ...state, shown: null, full: false };
    case 'full': return { ...state, full: action.on };
    case 'close': {
      const at = state.apps.findIndex(a => a.key === action.key);
      if (at < 0) return state;
      const apps = state.apps.filter(a => a.key !== action.key);
      const shown = state.shown === action.key ? (apps[at] || apps[at - 1])?.key ?? null : state.shown;
      return { apps, shown, full: state.full && !!shown };
    }
    default: return state;
  }
}

export const interruptsCall = (state, place) => place.call && state.apps.some(a => a.call && a.key === place.key && bare(a.url) !== bare(place.url));

export function callRequest(event, apps, frames) {
  const type = event.data?.type;
  if (type !== 'synergy:left' && type !== 'synergy:thread') return null;
  const from = apps.find(a => a.call && frames.get(a.key)?.contentWindow === event.source);
  if (!from || event.origin !== new URL(from.url).origin) return null;
  return { type, app: from };
}

export function canvasRequest(event, frames, loc = location) {
  const { type, channelId, canvasId, id, quote, messageId } = event.data || {};
  if (event.origin !== suiteBase('loop', loc) || !frames.some(f => f?.contentWindow === event.source)) return null;
  const channel = Number(channelId);
  if (!Number.isSafeInteger(channel) || channel < 1) return null;
  if (type === 'synergy-loop:thread' && /^\d{1,15}$/.test(messageId)) return { type: 'thread', channelId: channel, messageId: Number(messageId) };
  if (type !== 'synergy-loop:comment' || !UUID.test(id) || !UUID.test(canvasId) || typeof quote !== 'string' || !quote.trim()) return null;
  return { type: 'comment', channelId: channel, id, quote: quote.replace(/\s+/g, ' ').trim().slice(0, 300), url: `${suiteBase('loop', loc)}/canvas/${canvasId}?comment=${id}` };
}

export function openRequest(event, apps, frames, loc = location) {
  if (event.data?.type !== 'synergy:open' || typeof event.data.url !== 'string') return null;
  const from = apps.find(a => frames.get(a.key)?.contentWindow === event.source);
  if (!from || !placeOf(event.origin, '', loc)) return null;
  return placeOf(event.data.url, typeof event.data.name === 'string' ? event.data.name.slice(0, 200) : '', loc);
}
