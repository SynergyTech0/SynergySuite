export const RING_MS = 30000;

export function putHuddle(list, huddle) {
  const rest = list.filter(h => h.id !== huddle.id && h.channelId !== huddle.channelId);
  return huddle.endedAt ? list.filter(h => h.id !== huddle.id) : [...rest, huddle];
}

export const huddleIn = (list, channelId) => list.find(h => h.channelId === Number(channelId));
export const inHuddle = list => new Set(list.flatMap(h => h.here));

export function shouldRing(me, list, place, quiet) {
  if (!me || quiet || place?.notify === 'off') return false;
  return !list.some(h => h.here.includes(Number(me.id)));
}

export const ringOver = (ring, huddle, myId) => ring.huddle.id === huddle.id && (!!huddle.endedAt || huddle.here.includes(Number(myId)));

export function lasted(from, to) {
  const minutes = Math.round((new Date(to) - new Date(from)) / 60000);
  if (minutes < 1) return 'less than a minute';
  if (minutes < 60) return `${minutes} min`;
  return `${Math.floor(minutes / 60)} hr${minutes % 60 ? ` ${minutes % 60} min` : ''}`;
}

export function namesOf(ids, usersById, me) {
  const mine = id => Number(id) === Number(me.id);
  const names = [...ids.filter(mine), ...ids.filter(id => !mine(id))].map(id => (mine(id) ? 'You' : usersById[id]?.name)).filter(Boolean);
  if (names.length <= 2) return names.join(' and ');
  return `${names.slice(0, 2).join(', ')} and ${names.length - 2} more`;
}
