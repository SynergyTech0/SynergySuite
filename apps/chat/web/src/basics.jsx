import React, { useEffect, useRef, useState } from 'react';
import { api } from './api.js';
import { Avatar, Icon } from './App.jsx';

let pictures = new Map();
export const setPictures = list => { pictures = new Map((list || []).map(e => [e.name, e.id])); };
export const pictureNames = () => [...pictures.keys()];

export function Emoji({ value }) {
  const name = /^:([a-z0-9_-]+):$/.exec(value || '')?.[1];
  if (!name || !pictures.has(name)) return <>{value}</>;
  return <img className="emoji-pic" src={api.emojiUrl(pictures.get(name))} alt={value} title={value} />;
}

export function withPictures(html) {
  if (!pictures.size || !html.includes(':')) return html;
  let code = 0;
  return html.split(/(<[^>]*>)/).map(part => {
    if (part.startsWith('<')) {
      if (/^<code/.test(part)) code++;
      else if (/^<\/code/.test(part)) code--;
      return part;
    }
    return code ? part : part.replace(/:([a-z0-9_-]{2,30}):/g, (all, name) => pictures.has(name)
      ? `<img class="emoji-pic" src="${api.emojiUrl(pictures.get(name))}" alt="${all}" title="${all}">` : all);
  }).join('');
}

const plainRe = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
export const mentionsAny = (text, names) => names.some(n => new RegExp(`(^|[^\\p{L}\\p{N}_])@${plainRe(n)}(?![\\p{L}\\p{N}_-])`, 'iu').test(text));

export function isQuiet(me, now = new Date()) {
  if (me?.dnd_until && new Date(me.dnd_until) > now) return true;
  const { dnd_from: from, dnd_to: to } = me || {};
  if (from == null || to == null) return false;
  const at = now.getHours() * 60 + now.getMinutes();
  return from < to ? at >= from && at < to : at >= from || at < to;
}

export function shouldTell(channel, body, names) {
  if (channel?.notify === 'off') return false;
  return channel?.notify === 'all' || channel?.kind === 'dm' || mentionsAny(body, names);
}

const NOTICES = 'chat.notices';
export const noticesOn = () => 'Notification' in window && Notification.permission === 'granted' && localStorage.getItem(NOTICES) === 'on';
export function notice(title, body, tag, onOpen) {
  if (!noticesOn()) return;
  const n = new Notification(title, { body, tag, icon: '/favicon.png' });
  n.onclick = () => { window.focus(); n.close(); onOpen?.(); };
}

export const plainText = s => String(s || '').replace(/^📎 \[([^\]]*)\]\([^)]*\).*/u, '📎 $1').replace(/\[([^\]]+)\]\([^)]*\)/g, '$1').replace(/\*\*|~~|`/g, '').replace(/\s+/g, ' ').trim();

const at9 = days => { const d = new Date(); d.setDate(d.getDate() + days); d.setHours(9, 0, 0, 0); return d; };
const nextMonday = () => at9(((8 - new Date().getDay()) % 7) || 7);
export const fmtWhen = v => new Date(v).toLocaleString([], { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
const localValue = d => new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16);

export function WhenModal({ title, about, short, needsNote, action, onPick, onClose }) {
  const [at, setAt] = useState(() => localValue(at9(1)));
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  const quick = [
    ...(short ? [['In 20 minutes', () => new Date(Date.now() + 20 * 60000)], ['In 1 hour', () => new Date(Date.now() + 3600000)]] : []),
    ['Tomorrow at 9:00', () => at9(1)], ['Monday at 9:00', nextMonday],
  ];
  const go = async d => {
    if (needsNote && !note.trim()) { setProblem('Say what to remind you about.'); return; }
    setBusy(true); setProblem('');
    try { await onPick(d.toISOString(), note.trim()); } catch (e) { setProblem(e.message); setBusy(false); }
  };
  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal planner-modal" role="dialog" aria-label={title} onClick={e => e.stopPropagation()}>
        <h3>{title}</h3>
        {about && <p className="modal-sub">{about}</p>}
        {needsNote && <label>What about<input autoFocus value={note} maxLength={300} onChange={e => setNote(e.target.value)} placeholder="e.g. Call the printer company" /></label>}
        <div className="hook-buttons when-quick">
          {quick.map(([label, when]) => <button key={label} type="button" className="planner-go" disabled={busy} onClick={() => go(when())}>{label}</button>)}
        </div>
        <label>Or choose a date and time
          <input type="datetime-local" value={at} min={localValue(new Date())} onChange={e => setAt(e.target.value)} />
        </label>
        {problem && <p className="planner-problem" role="alert">{problem}</p>}
        <div className="modal-actions">
          <button type="button" onClick={onClose}>Cancel</button>
          <button type="button" className="primary" disabled={busy || !at} onClick={() => go(new Date(at))}>{action}</button>
        </div>
      </div>
    </div>
  );
}

const placeOf = r => r.kind === 'dm' ? (r.with || 'You') : `#${r.channelName}`;

export function LaterModal({ later, onClose, onReveal, onRemind, onChanged }) {
  const waiting = later.scheduled.length, due = later.reminders.length;
  const [tab, setTab] = useState(later.reminders.some(r => r.due) ? 'reminders' : later.scheduled.some(s => s.state === 'failed') ? 'scheduled' : 'saved');
  const [problem, setProblem] = useState('');
  const run = async fn => { setProblem(''); try { await fn(); } catch (e) { setProblem(e.message); } onChanged(); };
  const open = m => { onClose(); onReveal(m); };
  const tabs = [['saved', 'Saved', later.saved.length], ['reminders', 'Reminders', due], ['scheduled', 'Scheduled', waiting]];
  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal planner-modal" role="dialog" aria-label="Later" onClick={e => e.stopPropagation()}>
        <h3>Later</h3>
        <div className="tabs later-tabs" role="tablist">
          {tabs.map(([id, label, n]) => <button key={id} type="button" role="tab" aria-selected={tab === id} className={`tab ${tab === id ? 'active' : ''}`} onClick={() => setTab(id)}>{label}{n ? ` (${n})` : ''}</button>)}
        </div>
        {tab === 'saved' && (later.saved.length ? later.saved.map(m => (
          <div key={m.messageId} className="later-row">
            <button type="button" className="later-open" onClick={() => open(m)}>
              <span className="hit-meta">{m.author} · {placeOf(m)}</span><span className="later-text">{plainText(m.body).slice(0, 160)}</span>
            </button>
            <button type="button" className="planner-go" onClick={() => run(() => api.save(m.messageId, false))}>Remove</button>
          </div>)) : <p className="modal-sub">Save a message from its ⋯ menu and it waits here.</p>)}
        {tab === 'reminders' && <>
          {later.reminders.map(r => (
            <div key={r.id} className={`later-row ${r.due ? 'due' : ''}`}>
              <button type="button" className="later-open" disabled={!r.message} onClick={() => open(r.message)}>
                <span className="hit-meta">{r.due ? 'Due' : 'Due on'} {fmtWhen(r.dueAt)}{r.message ? ` · ${r.message.author} in ${placeOf(r.message)}` : ''}</span>
                <span className="later-text">{r.note || plainText(r.message?.body).slice(0, 160) || 'That message was deleted.'}</span>
              </button>
              <button type="button" className="planner-go" onClick={() => run(() => api.reminderDone(r.id))}>{r.due ? 'Done' : 'Cancel'}</button>
            </div>))}
          {!due && <p className="modal-sub">No reminders waiting.</p>}
          <button type="button" className="planner-go" onClick={onRemind}>New reminder</button>
        </>}
        {tab === 'scheduled' && (waiting ? later.scheduled.map(s => (
          <div key={s.id} className={`later-row ${s.state === 'failed' ? 'due' : ''}`}>
            <div className="later-open">
              <span className="hit-meta">{s.state === 'failed' ? 'Not sent' : fmtWhen(s.sendAt)} · {placeOf(s)}{s.parentId ? ' (thread)' : ''}</span>
              <span className="later-text">{plainText(s.body).slice(0, 160)}</span>
              {s.problem && <span className="planner-problem">{s.problem}</span>}
            </div>
            <button type="button" className="planner-go" onClick={() => run(() => api.scheduledNow(s.id))}>Send now</button>
            <button type="button" className="planner-go" onClick={() => run(() => api.scheduledCancel(s.id))}>Delete</button>
          </div>)) : <p className="modal-sub">Nothing is waiting to be sent. Use the clock next to the send button.</p>)}
        {problem && <p className="planner-problem" role="alert">{problem}</p>}
        <div className="modal-actions"><button type="button" onClick={onClose}>Close</button></div>
      </div>
    </div>
  );
}

const STATUSES = [['📅', 'In a meeting', 60], ['🚗', 'On the road', 60], ['🍽', 'At lunch', 60], ['🤒', 'Off sick', 1440], ['🌴', 'On holiday', 0]];
const toMinutes = v => { const [h, m] = v.split(':').map(Number); return h * 60 + m; };
const toTime = n => `${String(Math.floor(n / 60)).padStart(2, '0')}:${String(n % 60).padStart(2, '0')}`;
const inMinutes = n => n ? new Date(Date.now() + n * 60000).toISOString() : null;

export function StatusModal({ me, onClose, onSaved }) {
  const [emoji, setEmoji] = useState(me.status_emoji || '💬');
  const [text, setText] = useState(me.status_text || '');
  const [lasts, setLasts] = useState(0);
  const [hours, setHours] = useState(me.dnd_from != null);
  const [from, setFrom] = useState(toTime(me.dnd_from ?? 1320));
  const [to, setTo] = useState(toTime(me.dnd_to ?? 420));
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  const [alerts, setAlerts] = useState(noticesOn());
  const paused = me.dnd_until && new Date(me.dnd_until) > new Date();
  const change = async (b, close) => {
    setBusy(true); setProblem('');
    try { onSaved(await api.changeMe(b)); if (close) onClose(); } catch (e) { setProblem(e.message); }
    setBusy(false);
  };
  const toggleAlerts = async on => {
    setProblem('');
    if (!on) { localStorage.setItem(NOTICES, 'off'); setAlerts(false); return; }
    if (!('Notification' in window)) { setProblem('This browser can’t show notifications.'); return; }
    if (await Notification.requestPermission() !== 'granted') { setProblem('Your browser is blocking notifications from Chat. Allow them in the browser’s site settings.'); return; }
    localStorage.setItem(NOTICES, 'on'); setAlerts(true);
  };
  const save = () => {
    const kept = text.trim() === (me.status_text || '') && emoji === me.status_emoji && !lasts;
    return change({
      ...(kept ? {} : { status: text.trim() ? { emoji, text: text.trim(), until: inMinutes(lasts) } : { emoji: '', text: '' } }),
      dndHours: hours ? { from: toMinutes(from), to: toMinutes(to) } : null,
    }, true);
  };
  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal planner-modal" role="dialog" aria-label="Your status and notifications" onClick={e => e.stopPropagation()}>
        <h3>Your status and notifications</h3>
        <div className="hook-buttons when-quick">
          {STATUSES.map(([e, label, mins]) => <button key={label} type="button" className="planner-go" aria-pressed={text === label} onClick={() => { setEmoji(e); setText(label); setLasts(mins); }}>{e} {label}</button>)}
        </div>
        <div className="status-line">
          <input aria-label="Status emoji" className="status-emoji" value={emoji} maxLength={12} onChange={e => setEmoji(e.target.value)} />
          <input aria-label="Status" value={text} maxLength={100} placeholder="What’s your status?" onChange={e => setText(e.target.value)} />
          {text && <button type="button" className="planner-go" onClick={() => setText('')}>Clear</button>}
        </div>
        <label>Clear it
          <select value={lasts} onChange={e => setLasts(Number(e.target.value))}>
            <option value={0}>{me.status_until && text === me.status_text ? `On ${fmtWhen(me.status_until)}` : 'Don’t clear'}</option>
            <option value={30}>In 30 minutes</option><option value={60}>In 1 hour</option><option value={240}>In 4 hours</option><option value={1440}>In a day</option><option value={10080}>In a week</option>
          </select>
        </label>
        <label className="row"><input type="checkbox" checked={alerts} onChange={e => toggleAlerts(e.target.checked)} />
          <span><strong>Notifications on this computer</strong><br /><span className="opt">While Chat is open in a tab. Each channel’s menu chooses what you’re told about.</span></span></label>
        <div className="quiet-now">
          <strong>Do not disturb</strong>{paused ? <span className="opt"> until {fmtWhen(me.dnd_until)}</span> : null}
          <div className="hook-buttons">
            {paused ? <button type="button" className="planner-go" disabled={busy} onClick={() => change({ dndUntil: null })}>Turn off</button>
              : [['30 minutes', 30], ['1 hour', 60]].map(([label, n]) => <button key={label} type="button" className="planner-go" disabled={busy} onClick={() => change({ dndUntil: inMinutes(n) })}>{label}</button>)}
            {!paused && <button type="button" className="planner-go" disabled={busy} onClick={() => change({ dndUntil: at9(1).toISOString() })}>Until tomorrow</button>}
          </div>
        </div>
        <label className="row"><input type="checkbox" checked={hours} onChange={e => setHours(e.target.checked)} /><span><strong>Every day, no notifications</strong></span></label>
        {hours && <div className="status-line"><span>from</span><input type="time" aria-label="Quiet from" value={from} onChange={e => setFrom(e.target.value)} /><span>to</span><input type="time" aria-label="Quiet until" value={to} onChange={e => setTo(e.target.value)} /></div>}
        {problem && <p className="planner-problem" role="alert">{problem}</p>}
        <div className="modal-actions"><button type="button" onClick={onClose}>Cancel</button><button type="button" className="primary" disabled={busy || (hours && (!from || !to))} onClick={save}>Save</button></div>
      </div>
    </div>
  );
}

export function TeamsModal({ groups, people, me, workspaceId, onClose, onChanged }) {
  const [edit, setEdit] = useState(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  const run = async fn => {
    setBusy(true); setProblem('');
    try { await fn(); await onChanged(); setEdit(null); } catch (e) { setProblem(e.message); }
    setBusy(false);
  };
  const names = ids => ids.map(id => people.find(u => Number(u.id) === id)?.name).filter(Boolean).join(', ');
  const toggle = id => setEdit(g => ({ ...g, memberIds: g.memberIds.includes(id) ? g.memberIds.filter(x => x !== id) : [...g.memberIds, id] }));
  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal planner-modal" role="dialog" aria-label="Teams" onClick={e => e.stopPropagation()}>
        <h3>{edit ? edit.id ? `@${edit.was}` : 'New team' : 'Teams'}</h3>
        {!edit && <>
          <p className="modal-sub">Mention a team, such as @sales, and everyone in it is told.</p>
          {groups.map(g => {
            const may = g.createdBy === Number(me.id) || g.memberIds.includes(Number(me.id));
            return (
              <div key={g.id} className="later-row">
                <div className="later-open"><strong>@{g.handle}</strong><span className="later-text">{names(g.memberIds)}</span></div>
                {may && <button type="button" className="planner-go" onClick={() => setEdit({ ...g, was: g.handle })}>Change</button>}
              </div>);
          })}
          <button type="button" className="planner-go" onClick={() => setEdit({ handle: '', memberIds: [Number(me.id)] })}>New team</button>
        </>}
        {edit && <>
          <label>Name<div className="input-hash"><span>@</span><input autoFocus value={edit.handle} maxLength={30} placeholder="sales" onChange={e => setEdit({ ...edit, handle: e.target.value.toLowerCase().replace(/[^a-z0-9-]+/g, '-') })} /></div></label>
          <div className="dm-picker">{people.map(u => (
            <label key={u.id} className="dm-picker-item pick-row"><input type="checkbox" checked={edit.memberIds.includes(Number(u.id))} onChange={() => toggle(Number(u.id))} /><Avatar user={u} size={24} radius={6} /><span className="dm-picker-name">{u.name}</span></label>))}</div>
        </>}
        {problem && <p className="planner-problem" role="alert">{problem}</p>}
        <div className="modal-actions">
          {edit?.id && <button type="button" className="danger-text" disabled={busy} onClick={() => { if (confirm(`Delete @${edit.was}?`)) run(() => api.groupDelete(edit.id)); }}>Delete team</button>}
          <button type="button" onClick={edit ? () => { setEdit(null); setProblem(''); } : onClose}>{edit ? 'Cancel' : 'Close'}</button>
          {edit && <button type="button" className="primary" disabled={busy || edit.handle.length < 2 || !edit.memberIds.length} onClick={() => run(() => api.groupSave(edit.id, { workspaceId, handle: edit.handle, name: edit.id && edit.handle === edit.was ? edit.name : '', memberIds: edit.memberIds }))}>Save</button>}
        </div>
      </div>
    </div>
  );
}

export function EmojiModal({ emoji, me, workspaceId, onClose, onChanged }) {
  const [name, setName] = useState('');
  const [file, setFile] = useState(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  const run = async fn => {
    setBusy(true); setProblem('');
    try { await fn(); await onChanged(); setName(''); setFile(null); } catch (e) { setProblem(e.message); }
    setBusy(false);
  };
  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal planner-modal" role="dialog" aria-label="Custom emoji" onClick={e => e.stopPropagation()}>
        <h3>Custom emoji</h3>
        <p className="modal-sub">Anyone in this workspace can use them by typing the name between colons.</p>
        {emoji.map(e => (
          <div key={e.id} className="later-row">
            <div className="later-open emoji-row"><img className="emoji-pic big" src={api.emojiUrl(e.id)} alt="" /> :{e.name}:</div>
            {e.createdBy === Number(me.id) && <button type="button" className="planner-go" disabled={busy} onClick={() => run(() => api.emojiRemove(e.id))}>Remove</button>}
          </div>))}
        <label>Picture (PNG, JPEG, GIF or WebP, up to 128 KB)<input key={emoji.length} type="file" accept="image/png,image/jpeg,image/gif,image/webp" onChange={e => { const f = e.target.files?.[0] || null; setFile(f); if (f && !name) setName(f.name.replace(/\.[^.]*$/, '').toLowerCase().replace(/[^a-z0-9_-]+/g, '-').slice(0, 30)); }} /></label>
        <label>Name<input value={name} maxLength={30} placeholder="party-parrot" onChange={e => setName(e.target.value.toLowerCase().replace(/[^a-z0-9_-]+/g, '-'))} /></label>
        {problem && <p className="planner-problem" role="alert">{problem}</p>}
        <div className="modal-actions"><button type="button" onClick={onClose}>Close</button><button type="button" className="primary" disabled={busy || !file || name.length < 2} onClick={() => run(() => api.emojiAdd(workspaceId, name, file))}>Add emoji</button></div>
      </div>
    </div>
  );
}

export function ArchivedModal({ channels, onOpen, onClose }) {
  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal" role="dialog" aria-label="Archived channels" onClick={e => e.stopPropagation()}>
        <h3>Archived channels</h3>
        {channels.length ? <div className="dm-picker">{channels.map(c => <button key={c.id} type="button" className="dm-picker-item" onClick={() => onOpen(Number(c.id))}><span className="dm-picker-name">#{c.name}</span></button>)}</div>
          : <p className="modal-sub">None of your channels are archived.</p>}
        <div className="modal-actions"><button type="button" onClick={onClose}>Close</button></div>
      </div>
    </div>
  );
}

const QUICK = ['👍', '❤️', '😂', '🎉', '👀', '✅', '🙏', '🔥', '🚀', '💯'];
export function MessageMenu({ message, tools, onReact, onClose }) {
  const box = useRef(null);
  const [up, setUp] = useState(false);
  useEffect(() => {
    const rect = box.current.getBoundingClientRect();
    if (rect.bottom > window.innerHeight - 8) setUp(true);
    box.current.querySelector('button')?.focus({ preventScroll: true });
    const key = e => { if (e.key === 'Escape') onClose(); };
    const away = e => { if (!box.current?.contains(e.target) && !e.target.closest?.('.msg-more')) onClose(); };
    document.addEventListener('keydown', key); document.addEventListener('mousedown', away);
    return () => { document.removeEventListener('keydown', key); document.removeEventListener('mousedown', away); };
  }, []); // eslint-disable-line
  const pick = fn => () => { onClose(); fn(message); };
  const saved = tools.saved.has(Number(message.id));
  return (
    <div ref={box} className={`invite-pop msg-menu ${up ? 'up' : ''}`} role="menu" aria-label="Message options">
      {!tools.archived && <div className="react-row">{[...QUICK, ...pictureNames().map(n => `:${n}:`)].map(e => <button key={e} type="button" aria-label={`React ${e}`} onClick={() => { onClose(); onReact(e); }}><Emoji value={e} /></button>)}</div>}
      {!tools.archived && <button type="button" role="menuitem" className="invite-row" onClick={pick(tools.pin)}>{message.pinned ? 'Unpin' : 'Pin to this conversation'}</button>}
      <button type="button" role="menuitem" className="invite-row" onClick={pick(tools.save)}>{saved ? 'Remove from Later' : 'Save for later'}</button>
      <button type="button" role="menuitem" className="invite-row" onClick={pick(tools.remind)}>Remind me about this</button>
      {!message.parent_id && <button type="button" role="menuitem" className="invite-row" onClick={pick(tools.unread)}>Mark as unread from here</button>}
    </div>
  );
}

export function useRecorder(onClip, onProblem) {
  const [since, setSince] = useState(0);
  const [, tick] = useState(0);
  const rec = useRef(null);
  useEffect(() => () => { const r = rec.current; if (r) { r.keep = false; r.stop(); } }, []);
  useEffect(() => {
    if (!since) return undefined;
    const t = setInterval(() => tick(n => n + 1), 500);
    return () => clearInterval(t);
  }, [since]);
  const start = async () => {
    let stream;
    try { stream = await navigator.mediaDevices.getUserMedia({ audio: true }); } catch { onProblem(new Error('Chat can’t use the microphone. Allow it in your browser and try again.')); return; }
    const mimeType = ['audio/mp4', 'audio/ogg'].find(t => MediaRecorder.isTypeSupported(t));
    const r = new MediaRecorder(stream, mimeType ? { mimeType } : undefined);
    const parts = [];
    r.keep = true;
    r.ondataavailable = e => { if (e.data.size) parts.push(e.data); };
    r.onstop = () => {
      stream.getTracks().forEach(t => t.stop());
      rec.current = null; setSince(0);
      if (!r.keep || !parts.length) return;
      const type = r.mimeType.split(';')[0] || 'audio/webm';
      onClip(new File(parts, `Voice clip ${localValue(new Date()).replace('T', ' ').replace(':', '.')}.${type === 'audio/mp4' ? 'm4a' : type === 'audio/ogg' ? 'ogg' : 'weba'}`, { type }));
    };
    rec.current = r;
    r.start(1000); setSince(Date.now());
  };
  const stop = keep => { const r = rec.current; if (r) { r.keep = keep; r.stop(); } };
  const s = since ? Math.floor((Date.now() - since) / 1000) : 0;
  return { on: !!since, time: `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`, start, stop };
}

export const statusOf = u => u && (!u.status_until || new Date(u.status_until) > new Date()) && (u.status_emoji || u.status_text) ? u : null;
export function StatusMark({ user, full }) {
  const s = statusOf(user);
  if (!s) return null;
  return <span className="status-mark" title={s.status_text}>{s.status_emoji}{full && s.status_text ? ` ${s.status_text}` : ''}</span>;
}

export function PinsList({ channelId, stamp, usersById, archived, onReveal, flashError }) {
  const [pins, setPins] = useState(null);
  useEffect(() => {
    let live = true;
    api.pins(channelId).then(p => { if (live) setPins(p); }, e => { if (live) { setPins([]); flashError(e); } });
    return () => { live = false; };
  }, [channelId, stamp]); // eslint-disable-line
  if (!pins) return <div className="chan-intro"><p>Loading pins…</p></div>;
  if (!pins.length) return <div className="chan-intro"><p>Nothing is pinned here. Pin a message from its ⋯ menu so everyone can find it.</p></div>;
  return pins.map(m => (
    <div key={m.id} className="later-row">
      <button type="button" className="later-open" onClick={() => onReveal({ channelId, messageId: Number(m.id), parentId: m.parent_id ? Number(m.parent_id) : null })}>
        <span className="hit-meta">{usersById[m.user_id]?.name || ''} · {fmtWhen(m.created_at)}</span><span className="later-text">{plainText(m.body).slice(0, 240)}</span>
      </button>
      {!archived && <button type="button" className="planner-go" onClick={() => api.pin(m.id, false).then(() => setPins(l => l.filter(x => x.id !== m.id)), flashError)}>Unpin</button>}
    </div>
  ));
}
