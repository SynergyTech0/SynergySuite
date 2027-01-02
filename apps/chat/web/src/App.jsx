import React, { useEffect, useMemo, useRef, useState, useCallback } from 'react';
import { GUEST, api, connectWs } from './api.js';
import { GuestTag, GuestsModal } from './guests.jsx';
import { renderBody } from './render.js';
import {
  ArchivedModal, Emoji, EmojiModal, LaterModal, MessageMenu, PinsList, StatusMark, StatusModal, TeamsModal, WhenModal,
  fmtWhen, isQuiet, mentionsAny, notice, pictureNames, plainText, setPictures, shouldTell, useRecorder, withPictures,
} from './basics.jsx';
import { AiPanel, ThreadSummary } from './ai.jsx';
import { NewChannelModal, TemplateEditor } from './templates.jsx';
import { bare, suiteBase } from './inapp.js';
import { InAppBar, InAppPanel, useInApp } from './inapp.jsx';
import { canvasRequest } from './inapp.js';
import { huddleIn, inHuddle, putHuddle, ringOver, shouldRing } from './huddles.js';
import { HuddleCard, HuddlesModal, InviteModal, RingCard } from './huddles.jsx';

const fmtTime = ts => new Date(ts).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
const fmtDay = ts => {
  const d = new Date(ts), today = new Date();
  const yd = new Date(today); yd.setDate(today.getDate() - 1);
  if (d.toDateString() === today.toDateString()) return 'Today';
  if (d.toDateString() === yd.toDateString()) return 'Yesterday';
  return d.toLocaleDateString([], { weekday: 'long', month: 'long', day: 'numeric' });
};

const EMOJI = ['👍', '❤️', '😂', '🎉', '👀', '✅'];
const MEET_BASE = suiteBase('meet'); // SynergyMeet — video huddles
const PHONE_BASE = suiteBase('phone'); // Synergy Phone — voice calls
const DRIVE_BASE = suiteBase('drive'); // SynergyDrive — files
const LOOP_BASE = suiteBase('loop'); // Synergy Loop — live components
// Optional Synapse integration; the button only shows when VITE_SYNAPSE_URL is set at build time.
const SYNAPSE_URL = import.meta.env.VITE_SYNAPSE_URL || '';

// ---------- inline icons (Slack-ish line icons) ----------
const MANY_MISSED = 5;
const ICON = {
  home: 'M3 11 12 3l9 8M5 9.5V21h5v-6h4v6h5V9.5',
  dm: 'M5 5h14a1 1 0 0 1 1 1v9a1 1 0 0 1-1 1H9l-4 4V6a1 1 0 0 1 1-1z',
  bell: 'M12 3a5 5 0 0 0-5 5c0 3-1 4-2 5h14c-1-1-2-2-2-5a5 5 0 0 0-5-5zM10 19a2 2 0 0 0 4 0',
  files: 'M13 3H7a1 1 0 0 0-1 1v16a1 1 0 0 0 1 1h10a1 1 0 0 0 1-1V8zM13 3v5h5',
  more: 'M6 12h.01M12 12h.01M18 12h.01',
  compose: 'M4 20h4L19 9l-4-4L4 16zM14 6l4 4',
  search: 'M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14zM20 20l-4.3-4.3',
  caret: 'M6 9l6 6 6-6',
  star: 'M12 4l2.5 5.3 5.5.6-4 3.9 1.1 5.6L12 16.9 7.4 19.4l1.1-5.6-4-3.9 5.5-.6z',
  headphones: 'M4 13v-1a8 8 0 0 1 16 0v1M4 13a2 2 0 0 1 2 2v2a2 2 0 0 1-4 0v-2a2 2 0 0 1 2-2zM20 13a2 2 0 0 1 2 2v2a2 2 0 0 1-4 0v-2a2 2 0 0 1 2-2z',
  plus: 'M12 5v14M5 12h14',
  hash: 'M9 4 7 20M17 4l-2 16M4 9h16M3 15h16',
  lock: 'M6 11h12v9H6zM8 11V8a4 4 0 0 1 8 0v3',
  at: 'M16 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8zM16 8v5a3 3 0 0 0 5 2c1-2 1-4 0-6a9 9 0 1 0-4 9',
  video: 'M4 7h11v10H4zM15 10l5-3v10l-5-3',
  phone: 'M6.6 3.5 9 3l1.6 4.2-2 1.4a12 12 0 0 0 6.8 6.8l1.4-2L21 15l-.5 2.4A2 2 0 0 1 18.5 19 15.5 15.5 0 0 1 5 5.5a2 2 0 0 1 1.6-2z',
  mic: 'M12 4a3 3 0 0 0-3 3v5a3 3 0 0 0 6 0V7a3 3 0 0 0-3-3zM6 11a6 6 0 0 0 12 0M12 17v3',
  slash: 'M14 4 10 20',
  bold: 'M7 5h6a3.5 3.5 0 0 1 0 7H7zM7 12h7a3.5 3.5 0 0 1 0 7H7z',
  link: 'M9 15l6-6M10 6l1-1a4 4 0 0 1 6 6l-1 1M14 18l-1 1a4 4 0 0 1-6-6l1-1',
  listUl: 'M8 6h12M8 12h12M8 18h12M4 6h.01M4 12h.01M4 18h.01',
  listOl: 'M10 6h10M10 12h10M10 18h10M4 5v3M4 5h1M3 17h2l-2 3h2',
  code: 'M8 8l-4 4 4 4M16 8l4 4-4 4',
  quote: 'M7 7H4v6h3l-1 4M17 7h-3v6h3l-1 4',
  emoji: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM9 10h.01M15 10h.01M8 14a4 4 0 0 0 8 0',
  send: 'M4 12l16-8-6 16-2-6-8-2z',
  share: 'M8 11l8-4M8 13l8 4M6 9.5a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5zM18 3.5a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5zM18 15.5a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5z',
  board: 'M3 4h18v12H3zM8 20l4-4 4 4M7 12c2-3 3-3 5-1s3 1 5-2',
  canvas: 'M5 3h14v18H5zM8 8h8M8 12h8M8 16h5',
  planner: 'M4 4h16v16H4zM8 8v8M12 8v5M16 8v3',
  hook: 'M5 9h14v10H5zM12 9V5M9 13v2M15 13v2M12 5h.01',
  clock: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM12 7v5l3 2',
  pin: 'M9 4h6l-1 6 3 3H7l3-3zM12 13v7',
  back: 'M15 5l-7 7 7 7',
  close: 'M6 6l12 12M18 6L6 18',
  spark: 'M11 3l2 6 6 2-6 2-2 6-2-6-6-2 6-2zM19 16v5M16.5 18.5h5',
  grow: 'M4 9V4h5M20 15v5h-5M4 4l6 6M20 20l-6-6',
  shrink: 'M10 4v6H4M14 20v-6h6M10 10L4 4M14 14l6 6',
  out: 'M14 4h6v6M20 4l-9 9M18 14v6H4V6h6',
};
// ---------- Loop components ----------
// A Loop component link in a message shows the component itself, live: everyone in the
// conversation sees the same task list, poll or table and edits it in place.
const LOOP_LINK = /https?:\/\/[^\s/<>"]+\/(?:c|embed)\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})/gi;

function loopComponentsIn(body) {
  const ids = [];
  for (const m of String(body || '').matchAll(LOOP_LINK)) {
    let origin = '';
    try { origin = new URL(m[0]).origin; } catch { continue; }
    const id = m[1].toLowerCase();
    if (origin === LOOP_BASE && !ids.includes(id)) ids.push(id);
  }
  return ids.slice(0, 3);
}

function LoopEmbed({ id }) {
  const ref = useRef(null);
  const [height, setHeight] = useState(140);
  useEffect(() => {
    // The component reports its own height, so the frame never needs a scroll bar.
    const onMessage = (e) => {
      if (e.origin !== LOOP_BASE || e.source !== ref.current?.contentWindow) return;
      if (e.data?.type === 'synergy-loop:height' && e.data.id === id && Number.isFinite(e.data.height)) {
        setHeight(Math.min(Math.max(Math.round(e.data.height), 48), 900));
      }
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, [id]);
  return <iframe ref={ref} className="loop-embed" title="Loop component" src={`${LOOP_BASE}/embed/${id}`} style={{ height }} loading="lazy" />;
}

function GuestCanvas({ channelId }) {
  const [page, setPage] = useState(null);
  const [problem, setProblem] = useState('');
  useEffect(() => { api.canvasText(channelId).then(setPage, e => setProblem(e.message)); }, [channelId]);
  return (
    <div className="msg-list files-list">
      {page ? <div className="guest-canvas msg-text" dangerouslySetInnerHTML={{ __html: renderBody(page.markdown?.trim() || 'This canvas is empty.', [], { page: true }) }} />
        : <div className="chan-intro"><p role={problem ? 'alert' : undefined}>{problem || 'Opening the canvas…'}</p></div>}
    </div>
  );
}

// ---------- Canvas ----------
function CanvasTab({ channelId, stamp, frameRef, flashError }) {
  const [canvas, setCanvas] = useState(null);
  const [problem, setProblem] = useState('');
  const load = useCallback(() => api.canvas(channelId).then(c => { setCanvas({ ...c, stamp }); setProblem(''); }, e => setProblem(e.message)), [channelId, stamp]);
  useEffect(() => { load(); }, [load]);
  if (!canvas) return (
    <div className="msg-list files-list"><div className="chan-intro">
      <p role={problem ? 'alert' : undefined}>{problem || 'Opening the canvas…'}</p>
      {problem && <button type="button" className="planner-go" onClick={load}>Try again</button>}
    </div></div>
  );
  return (
    <div className="canvas-tab">
      {canvas.canManage && (
        <label className="canvas-who">Who can change this canvas
          <select value={canvas.edit} onChange={e => {
            const edit = e.target.value;
            api.canvasEdit(channelId, edit).then(() => setCanvas(c => ({ ...c, edit })), flashError);
          }}>
            <option value="everyone">Everyone here</option>
            <option value="managers">Only me</option>
          </select>
        </label>
      )}
      <iframe key={canvas.stamp} ref={frameRef} title="Canvas" src={canvas.url} allow="clipboard-read; clipboard-write" />
    </div>
  );
}

function CanvasCommentModal({ ask, users, onDone, flashError }) {
  const box = useRef(null);
  useEffect(() => { box.current?.querySelector('textarea')?.focus(); }, []);
  return (
    <div className="modal-backdrop" onClick={() => onDone(null)}>
      <div ref={box} className="modal" role="dialog" aria-modal="true" aria-labelledby="canvas-comment" onClick={e => e.stopPropagation()}
        onKeyDown={e => { if (e.key === 'Escape') onDone(null); }}>
        <h3 id="canvas-comment">Comment on the canvas</h3>
        <blockquote className="canvas-quote">{ask.quote}</blockquote>
        <Composer placeholder="Write a comment" users={users} onTyping={() => {}} flashError={flashError}
          onSend={async text => {
            const body = `> ${ask.quote}\n${text}\n[On the canvas](${ask.url})`;
            try {
              const sent = await sendGuarded(o => api.send(ask.channelId, body, undefined, o));
              if (sent) onDone(sent);
              return !!sent;
            } catch (e) { flashError(e); return false; }
          }} />
        <div className="modal-actions"><button type="button" onClick={() => onDone(null)}>Cancel</button></div>
      </div>
    </div>
  );
}

// ---------- Planner ----------
const PLANNER_CARD = /https?:\/\/[^\s/<>"]+\/b\/[0-9a-f-]{36}\?card=([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})/gi;
let plannerBase = '';

function plannerCardsIn(body) {
  const ids = [];
  for (const m of String(body || '').matchAll(PLANNER_CARD)) {
    let origin = '';
    try { origin = new URL(m[0]).origin; } catch { continue; }
    const id = m[1].toLowerCase();
    if (origin === plannerBase && !ids.includes(id)) ids.push(id);
  }
  return ids.slice(0, 3);
}

const CARD_CHANGED = 'planner-card-changed';
const CARD_PICKS = {
  move: { label: 'Move to', from: 'lists', nameOf: x => x.title, empty: 'Choose a list' },
  assign: { label: 'Assign to', from: 'people', nameOf: x => x.me ? `${x.name} (you)` : x.name, empty: 'Choose a person' },
  agent: { label: 'Ask', from: 'agents', nameOf: x => x.name, empty: 'Choose an agent' },
};

function PlannerCard({ id, message }) {
  const [card, setCard] = useState(null);
  const [options, setOptions] = useState(null);
  const [pick, setPick] = useState('');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  const box = useRef(null);
  const channelId = Number(message.channel_id);

  useEffect(() => {
    let live = true;
    const load = () => api.plannerCard(id).then(c => { if (live) setCard(c); }).catch(() => {});
    const onChange = e => { if (e.detail === id) load(); };
    load();
    window.addEventListener(CARD_CHANGED, onChange);
    return () => { live = false; window.removeEventListener(CARD_CHANGED, onChange); };
  }, [id]);
  useEffect(() => { if (box.current) keepAtEnd({ target: box.current }); }, [card, pick, options, problem]);
  if (!card) return null;

  const run = async fn => {
    setBusy(true); setProblem('');
    try { await fn(); } catch (e) { setProblem(e.message); }
    setBusy(false);
  };
  const open = kind => {
    setProblem('');
    setPick(p => p === kind ? '' : kind);
    if (!options) api.plannerOptions(id, channelId).then(setOptions, e => { setPick(''); setProblem(e.message); });
  };
  const change = b => run(async () => { setCard(await api.plannerChange(id, { channelId, ...b })); setPick(''); });
  const choose = value => {
    if (!value) return undefined;
    if (pick === 'move') return change({ listId: value });
    if (pick === 'assign') return change({ assigneeId: value === 'nobody' ? null : value });
    return run(async () => { await api.plannerHandoff(id, { channelId, messageId: Number(message.id), agentId: Number(value) }); setPick(''); });
  };

  const due = card.dueDate && new Date(card.dueDate);
  const late = due && !card.done && due.getTime() + 86400000 <= Date.now();
  const people = [...new Set([card.assignee?.name, ...card.members].filter(Boolean))];
  const p = CARD_PICKS[pick];
  const list = (p && options?.[p.from]) || [];
  return (
    <div ref={box} className="planner-card" role="group" aria-label={[card.key, card.title].filter(Boolean).join(' ')}>
      <a className="planner-card-link" href={card.url} target="_blank" rel="noopener noreferrer">
        <span className="planner-card-top">{card.key && <span>{card.key}</span>}<span>{card.board}</span></span>
        <span className={`planner-card-title ${card.done ? 'done' : ''}`}>{card.title}</span>
        <span className="planner-card-facts">
          <span className={`planner-list ${card.done ? 'done' : ''}`}>{card.list || (card.done ? 'Done' : 'Open')}</span>
          {due && <span className={late ? 'late' : ''}>Due {due.toLocaleDateString([], { month: 'short', day: 'numeric', timeZone: 'UTC' })}</span>}
          {people.length > 0 && <span>{people.join(', ')}</span>}
        </span>
      </a>
      <div className="planner-card-actions">
        {card.canChange && <>
          <button type="button" disabled={busy} aria-expanded={pick === 'move'} onClick={() => open('move')}>Move</button>
          <button type="button" disabled={busy} aria-expanded={pick === 'assign'} onClick={() => open('assign')}>Assign</button>
          <button type="button" disabled={busy} onClick={() => change({ done: !card.done })}>{card.done ? 'Reopen' : 'Done'}</button>
        </>}
        <button type="button" disabled={busy} aria-expanded={pick === 'agent'} onClick={() => open('agent')}>Ask an agent</button>
      </div>
      {p && options && (list.length > 0 || pick === 'assign' ? (
        <label className="planner-card-pick">{p.label}
          <select autoFocus disabled={busy} value="" onChange={e => choose(e.target.value)}>
            <option value="">{p.empty}</option>
            {pick === 'assign' && card.assignee && <option value="nobody">Nobody</option>}
            {list.filter(x => x.id !== (pick === 'move' ? card.listId : pick === 'assign' ? card.assignee?.id : null))
              .map(x => <option key={x.id} value={x.id}>{p.nameOf(x)}</option>)}
          </select>
        </label>
      ) : <p className="planner-card-note">{pick === 'agent' ? 'No agents are in this conversation.' : 'This board has no lists.'}</p>)}
      {problem && <p className="planner-problem" role="alert">{problem}</p>}
    </div>
  );
}

// ---------- Apps in channels ----------
const ITEM_CHANGED = 'app-item-changed';
const APP_CARDS = { desk: false, crm: true };
const SUITE_APPS = ['Planner', 'Desk', 'CRM', 'Calendar', 'Status'];

function AppItemCard({ message }) {
  const { app, key } = message.app_item;
  const [open, setOpen] = useState(!APP_CARDS[app]);
  const [item, setItem] = useState(null);
  const [pick, setPick] = useState('');
  const [draft, setDraft] = useState('');
  const [email, setEmail] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  const box = useRef(null);
  const id = Number(message.id);

  useEffect(() => {
    if (!open) return undefined;
    let live = true;
    const load = () => api.appItem(id).then(v => { if (live) setItem(v); }, e => { if (live && APP_CARDS[app]) setProblem(e.message); });
    const onChange = e => { if (e.detail === key) load(); };
    load();
    window.addEventListener(ITEM_CHANGED, onChange);
    return () => { live = false; window.removeEventListener(ITEM_CHANGED, onChange); };
  }, [id, open, key, app]);
  useEffect(() => { if (box.current) keepAtEnd({ target: box.current }); }, [item, pick, problem]);

  const run = async fn => {
    setBusy(true); setProblem('');
    try {
      const next = await fn();
      setItem(next); setPick('');
      if (next.warning) setProblem(next.warning);
      return true;
    } catch (e) { setProblem(e.message); return false; } finally { setBusy(false); }
  };
  const toggle = name => { setProblem(''); setPick(p => p === name ? '' : name); };
  const send = async () => {
    if (await run(() => api.appItemReply(id, draft, email))) { setDraft(''); setEmail(false); }
  };

  if (!item) {
    if (!APP_CARDS[app]) return null;
    return (
      <div className="app-details">
        {!open && <button type="button" className="planner-go" onClick={() => setOpen(true)}>Show details</button>}
        {open && !problem && <span className="planner-card-note">Loading…</span>}
        {problem && <p className="planner-problem" role="alert">{problem}</p>}
      </div>
    );
  }
  const action = item.actions.find(a => a.id === pick);
  return (
    <div ref={box} className="planner-card" role="group" aria-label={item.title}>
      <a className="planner-card-link" href={item.url} target="_blank" rel="noopener noreferrer">
        <span className="planner-card-top">{item.top.map(t => <span key={t}>{t}</span>)}</span>
        <span className="planner-card-title">{item.title}</span>
        <span className="planner-card-facts">
          {item.state && <span className={`planner-list ${item.tone === 'good' ? 'done' : item.tone === 'bad' ? 'bad' : ''}`}>{item.state}</span>}
          {item.facts.map((f, i) => <span key={i}>{f}</span>)}
        </span>
      </a>
      {(item.reply || item.actions.length > 0) && (
        <div className="planner-card-actions">
          {item.reply && <button type="button" disabled={busy} aria-expanded={pick === 'reply'} onClick={() => toggle('reply')}>Reply</button>}
          {item.actions.map(a => <button key={a.id} type="button" disabled={busy} aria-expanded={pick === a.id} onClick={() => toggle(a.id)}>{a.label}</button>)}
        </div>
      )}
      {action && (
        <label className="planner-card-pick">{action.pick}
          <select autoFocus disabled={busy} value={action.value} onChange={e => { const { value } = e.target; run(() => api.appItemChange(id, action.id, value)); }}>
            {!action.options.some(o => o.value === action.value) && <option value={action.value}>{action.value}</option>}
            {action.options.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
          </select>
        </label>
      )}
      {pick === 'reply' && item.reply && (
        <div className="app-reply">
          <div className="app-reply-to" role="radiogroup" aria-label="Who sees this">
            <label><input type="radio" name={`to-${id}`} checked={!email} onChange={() => setEmail(false)} /> Staff note</label>
            <label><input type="radio" name={`to-${id}`} checked={email} onChange={() => setEmail(true)} /> Email {item.reply.to}</label>
          </div>
          <textarea autoFocus rows={3} value={draft} disabled={busy} onChange={e => setDraft(e.target.value)}
            aria-label={email ? `Email to ${item.reply.to}` : 'Staff note'}
            placeholder={email ? `Write to ${item.reply.to}` : 'Only staff see this on the ticket'} />
          <button type="button" className="planner-go" disabled={busy || !draft.trim()} onClick={send}>{email ? 'Send email' : 'Add note'}</button>
        </div>
      )}
      {problem && <p className="planner-problem" role="alert">{problem}</p>}
    </div>
  );
}

function AppLink({ app, link, busy, onSave, onRemove }) {
  const change = (events, options = link.options) => onSave({ target: link.target, events, options });
  return (
    <fieldset className="planner-link" disabled={busy}>
      <div className="planner-link-head">
        <b>{app.name}{link.targetName ? `: ${link.targetName}` : ''}</b>
        <button type="button" onClick={onRemove}>Remove</button>
      </div>
      {app.pushed && !link.paused && !link.targetName && <p className="hook-facts" role="status">Waiting for the first event from {app.name}.</p>}
      {link.paused ? (
        <div className="planner-paused">Updates have stopped.{app.pushed ? ' Remove this, then add it again.'
          : <button type="button" onClick={() => change(link.events)}>Add again</button>}</div>
      ) : (
        <div className="planner-events">
          {app.events.map(ev => (
            <label key={ev.id}>
              <input type="checkbox" checked={link.events.includes(ev.id)}
                onChange={e => change(e.target.checked ? [...link.events, ev.id] : link.events.filter(x => x !== ev.id))} />
              {ev.label}
            </label>
          ))}
          {app.id === 'calendar' && link.events.includes('today') && (
            <label>Morning list at
              <select value={link.options.hour} onChange={e => change(link.events, { ...link.options, hour: Number(e.target.value) })}>
                {[5, 6, 7, 8, 9, 10, 11].map(h => <option key={h} value={h}>{h}:00 am</option>)}
              </select>
            </label>
          )}
          {app.id === 'calendar' && link.events.includes('reminders') && (
            <label>Remind
              <select value={link.options.minutes} onChange={e => change(link.events, { ...link.options, minutes: Number(e.target.value) })}>
                {[5, 10, 15, 30, 60].map(m => <option key={m} value={m}>{m} minutes before</option>)}
              </select>
            </label>
          )}
        </div>
      )}
    </fieldset>
  );
}

function GithubSetup({ setup }) {
  return (
    <div className="planner-link hook-fresh">
      <b>Copy these into GitHub now; they aren’t shown again.</b>
      <p>In GitHub, open the repository’s or organization’s Settings, then Webhooks, then Add webhook.</p>
      <CopyField label="Payload URL" value={setup.address} />
      <CopyField label="Secret" value={setup.secret} />
      <p>Choose “Send me everything”, then Add webhook. You pick what gets posted here.</p>
    </div>
  );
}

function AppsModal({ channel, label, onClose, onPlanner, onHooks }) {
  const [data, setData] = useState(null);
  const [fresh, setFresh] = useState(null);
  const [calendars, setCalendars] = useState(null);
  const [pick, setPick] = useState('');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  const id = Number(channel.id);

  const run = async fn => {
    setBusy(true); setProblem('');
    try {
      const made = await fn?.();
      if (made?.setup) setFresh(made);
      setData(await api.channelApps(id));
    } catch (e) { setProblem(e.message); }
    setBusy(false);
  };
  useEffect(() => { run(); }, [id]); // eslint-disable-line
  const waiting = fresh && (data?.links || []).some(l => l.id === fresh.id && !l.targetName);
  useEffect(() => {
    if (!waiting) return undefined;
    const timer = setInterval(() => api.channelApps(id).then(setData, () => {}), 3000);
    return () => clearInterval(timer);
  }, [waiting, id]);

  const byId = Object.fromEntries((data?.apps || []).map(a => [a.id, a]));
  const links = data?.links || [];
  const open = (data?.apps || []).filter(a => a.targets || a.pushed || !links.some(l => l.app === a.id));
  const free = (calendars || []).filter(c => !links.some(l => l.app === 'calendar' && l.target === c.id));
  const add = a => a.targets
    ? run(async () => { setCalendars(await api.appTargets(a.id)); setPick(''); })
    : run(() => api.channelAppAdd(id, a.id, {}));
  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal planner-modal" role="dialog" aria-modal="true" aria-labelledby="apps-title" onClick={e => e.stopPropagation()}
        onKeyDown={e => { if (e.key === 'Escape') onClose(); }}>
        <h3 id="apps-title">Apps in #{label}</h3>
        <p className="modal-sub">An app posts its updates here for everyone in the channel, using what the person who added it can see.</p>
        {links.map(l => byId[l.app] && (
          <AppLink key={l.id} app={byId[l.app]} link={l} busy={busy}
            onSave={b => run(() => api.channelAppAdd(id, l.app, b))} onRemove={() => run(() => api.channelAppRemove(id, l.id))} />
        ))}
        {waiting && <GithubSetup setup={fresh.setup} />}
        {problem && <p className="planner-problem" role="alert">{problem}</p>}
        {data && <>
          <h4 className="app-add-title">Add an app</h4>
          <ul className="app-list">
            {open.map(a => (
              <li key={a.id}>
                <Avatar user={a} size={34} />
                <span className="app-about"><b>{a.name}</b><span>{a.about}</span></span>
                {a.targets && calendars ? null : <button type="button" className="planner-go" disabled={busy} aria-label={`Add ${a.name}`} onClick={() => add(a)}>Add</button>}
                {a.targets && calendars && (free.length > 0 ? (
                  <span className="planner-add app-target">
                    <select autoFocus aria-label="Which calendar" value={pick} onChange={e => setPick(e.target.value)}>
                      <option value="">Choose a calendar</option>
                      {free.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
                    </select>
                    <button type="button" className="planner-go" disabled={!pick || busy}
                      onClick={() => run(async () => { await api.channelAppAdd(id, a.id, { target: pick }); setPick(''); setCalendars(null); })}>Add</button>
                    {pick.startsWith('mine:') && <span className="app-warn">Everyone in this channel will see the names, times and places of your meetings.</span>}
                  </span>
                ) : <span className="app-warn">Every calendar you can open is already here.</span>)}
              </li>
            ))}
            <li>
              <Avatar user={{ name: 'Planner', color: '#0f766e' }} size={34} />
              <span className="app-about"><b>Planner</b><span>Updates from a board’s cards.</span></span>
              <button type="button" className="planner-go" aria-label="Choose Planner boards" onClick={onPlanner}>Boards</button>
            </li>
            <li>
              <Avatar user={{ name: 'Webhook', color: '#57534e' }} size={34} />
              <span className="app-about"><b>Agent or webhook</b><span>Anything else that can post to a web address.</span></span>
              <button type="button" className="planner-go" aria-label="Agents and webhooks" onClick={onHooks}>Set up</button>
            </li>
          </ul>
        </>}
        <div className="modal-actions"><button onClick={onClose}>Done</button></div>
      </div>
    </div>
  );
}

// ---------- Files in Drive ----------
const FILE_MESSAGE = /^📎 \[([^\]]*)\]\((\S+?)\)/u;
const FILE_KINDS = [['image', /\.(png|jpe?g|gif|webp|avif|bmp)$/i], ['video', /\.(mp4|m4v|webm|ogv)$/i], ['audio', /\.(mp3|wav|ogg|oga|m4a|flac|weba)$/i]];
let driveBase = '';

function fileIn(body) {
  const m = FILE_MESSAGE.exec(body || '');
  const kind = m && FILE_KINDS.find(([, re]) => re.test(m[1]))?.[0];
  if (!kind) return null;
  try {
    const u = new URL(m[2]);
    const id = u.searchParams.get('preview') || '';
    return u.origin === driveBase && /^[0-9a-f-]{36}$/i.test(id) ? { kind, id, name: m[1], url: m[2] } : null;
  } catch { return null; }
}

const guestUrl = (channelId, url) => {
  const id = GUEST && URL.canParse(url) && new URL(url).searchParams.get('preview');
  return id ? location.origin + api.fileUrl(channelId, id) : url;
};
const guestFile = (channelId, body) => (body || '').replace(FILE_MESSAGE, (all, name, url) => `📎 [${name}](${guestUrl(channelId, url)})`);

function keepAtEnd(e) {
  const list = e.target.closest('.msg-list');
  if (list && list.scrollHeight - list.scrollTop - list.clientHeight < 400) list.scrollTop = list.scrollHeight;
}

function FileEmbed({ channelId, file }) {
  const [gone, setGone] = useState(false);
  if (gone) return null;
  const src = api.fileUrl(channelId, file.id);
  const onError = () => setGone(true);
  if (file.kind === 'image') {
    return (
      <a className="file-embed" data-name={file.name} href={GUEST ? src : file.url} target="_blank" rel="noopener noreferrer">
        <img src={src} alt={file.name} onLoad={keepAtEnd} onError={onError} />
      </a>
    );
  }
  if (file.kind === 'video') {
    return <video className="file-embed" src={src} controls playsInline preload="metadata" aria-label={file.name} onLoadedMetadata={keepAtEnd} onError={onError} />;
  }
  return <audio className="file-embed" src={src} controls preload="metadata" aria-label={file.name} onError={onError} />;
}

const PLANNER_EVENTS = [
  ['created', 'Cards created'],
  ['moved', 'Cards moved'],
  ['done', 'Cards completed'],
  ['comments', 'Comments'],
  ['assigned', 'People assigned'],
  ['due', 'Due dates'],
  ['sprints', 'Sprints started and completed'],
];

function CopyField({ label, value }) {
  const [copied, setCopied] = useState(false);
  return (
    <label>{label}
      <span className="planner-add">
        <input readOnly value={value} onFocus={e => e.target.select()} />
        <button type="button" className="planner-go" onClick={() => navigator.clipboard.writeText(value).then(() => setCopied(true), () => {})}>{copied ? 'Copied' : 'Copy'}</button>
      </span>
    </label>
  );
}

function HookForm({ hook, busy, onSave, onCancel }) {
  const [name, setName] = useState('');
  const [url, setUrl] = useState(hook?.url || '');
  const [on, setOn] = useState(hook?.on || 'mention');
  const [auth, setAuth] = useState('');
  const keeps = hook?.hasAuth && url.trim() === hook.url;
  const submit = e => {
    e.preventDefault();
    onSave({ ...(hook ? {} : { name }), url: url.trim(), on, ...(auth.trim() ? { auth } : {}) });
  };
  return (
    <form className="hook-form" onSubmit={submit}>
      {!hook && <label>Name
        <input autoFocus required minLength={2} maxLength={40} value={name} onChange={e => setName(e.target.value)} placeholder="Build bot" />
      </label>}
      <label>Send messages to (optional)
        <input type="url" value={url} onChange={e => setUrl(e.target.value)} placeholder="https://" />
      </label>
      {url.trim() && <>
        <label>When
          <select value={on} onChange={e => setOn(e.target.value)}>
            <option value="mention">Someone mentions it or replies in its thread</option>
            <option value="all">Anyone posts in this channel</option>
          </select>
        </label>
        <label>Authorization header (optional)
          <input type="password" autoComplete="off" value={auth} onChange={e => setAuth(e.target.value)} placeholder={keeps ? 'Saved. Type to replace it.' : 'Bearer …'} />
        </label>
      </>}
      <div className="hook-buttons">
        <button type="submit" className="planner-go" disabled={busy || (!hook && name.trim().length < 2)}>{hook ? 'Save' : 'Add'}</button>
        <button type="button" className="planner-go" onClick={onCancel}>Cancel</button>
      </div>
    </form>
  );
}

function HooksModal({ channel, label, onClose }) {
  const [hooks, setHooks] = useState(null);
  const [fresh, setFresh] = useState(null);
  const [editing, setEditing] = useState(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  const id = Number(channel.id);

  const run = async fn => {
    setBusy(true); setProblem('');
    try {
      const made = await fn?.();
      if (made?.address) setFresh(made);
      if (fn) setEditing(null);
      setHooks(await api.hooks(id));
    } catch (e) { setProblem(e.message); }
    setBusy(false);
  };
  useEffect(() => { run(); }, [id]); // eslint-disable-line

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal planner-modal" role="dialog" aria-modal="true" aria-labelledby="hooks-title" onClick={e => e.stopPropagation()}
        onKeyDown={e => { if (e.key === 'Escape') onClose(); }}>
        <h3 id="hooks-title">Agents and webhooks in #{label}</h3>
        <p className="modal-sub">Each one gets its own name and a secret address it can post to. Give it an address of its own and Chat sends it messages, then posts its answers in the thread.</p>
        {fresh && (
          <div className="planner-link hook-fresh" role="status">
            <b>{fresh.name} is ready. Copy these now; they aren’t shown again.</b>
            <CopyField label="Address to post to" value={fresh.address} />
            <CopyField label="Signing secret, to check messages came from Chat" value={fresh.secret} />
            <p>Post JSON such as <code>{'{"text": "Hello"}'}</code>. Anyone with the address can post here. Add <code>/whiteboard</code> to the end of it to read this channel’s whiteboard or draw on it, or <code>/canvas</code> to post <code>{'{"add": "text"}'}</code> to its canvas.</p>
            <div className="hook-buttons"><button type="button" onClick={() => setFresh(null)}>I’ve copied them</button></div>
          </div>
        )}
        {(hooks || []).map(h => (
          <fieldset key={h.id} className="planner-link" disabled={busy}>
            <div className="planner-link-head">
              <b>{h.name}</b>
              <span className="hook-buttons">
                <button type="button" onClick={() => setEditing(h.id)}>Edit</button>
                <button type="button" onClick={() => { if (confirm(`Give ${h.name} a new address and secret? The old ones stop working.`)) run(() => api.hookAddress(id, h.id)); }}>New address</button>
                <button type="button" onClick={() => { if (confirm(`Remove ${h.name} from this channel?`)) run(async () => { await api.hookRemove(id, h.id); setFresh(f => f?.id === h.id ? null : f); }); }}>Remove</button>
              </span>
            </div>
            {editing === h.id
              ? <HookForm hook={h} busy={busy} onSave={b => run(() => api.hookChange(id, h.id, b))} onCancel={() => setEditing(null)} />
              : <p className="hook-facts">{h.url ? `Sends ${h.on === 'all' ? 'every message' : 'mentions and thread replies'} to ${new URL(h.url).hostname}` : 'Only posts here'}</p>}
            {!h.active && <p className="planner-problem">Stopped: the person who added it left this channel. Remove it and add it again.</p>}
            {h.paused
              ? <div className="planner-paused">Sending has stopped. {h.lastError}.
                <button type="button" onClick={() => run(() => api.hookChange(id, h.id, {}))}>Turn on again</button></div>
              : h.lastError && <p className="planner-problem">Last message wasn’t delivered. {h.lastError}.</p>}
          </fieldset>
        ))}
        {problem && <p className="planner-problem" role="alert">{problem}</p>}
        {editing === 'new'
          ? <HookForm busy={busy} onSave={b => run(() => api.hookAdd(id, b))} onCancel={() => setEditing(null)} />
          : hooks && <button type="button" className="planner-go" onClick={() => setEditing('new')}>Add an agent or webhook</button>}
        <div className="modal-actions"><button onClick={onClose}>Done</button></div>
      </div>
    </div>
  );
}

function PlannerBoardsModal({ channel, label, onClose }) {
  const [boards, setBoards] = useState(null);
  const [links, setLinks] = useState([]);
  const [pick, setPick] = useState('');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  const id = Number(channel.id);

  const run = async fn => {
    setBusy(true); setProblem('');
    try { await fn(); setLinks((await api.plannerLinks(id)).boards); } catch (e) { setProblem(e.message); }
    setBusy(false);
  };
  useEffect(() => {
    run(async () => { setBoards(await api.plannerBoards()); });
  }, [id]); // eslint-disable-line

  const open = (boards || []).filter(b => !links.some(l => l.boardId === b.id));
  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal planner-modal" role="dialog" aria-modal="true" aria-labelledby="planner-title" onClick={e => e.stopPropagation()}
        onKeyDown={e => { if (e.key === 'Escape') onClose(); }}>
        <h3 id="planner-title">Planner boards in #{label}</h3>
        <p className="modal-sub">Updates from a connected board are posted here for everyone in the channel, including people who aren’t on the board. Replies under a card become comments on it.</p>
        {links.map(l => (
          <fieldset key={l.boardId} className="planner-link" disabled={busy}>
            <div className="planner-link-head">
              <a href={l.url} target="_blank" rel="noopener noreferrer">{l.title}</a>
              <button type="button" onClick={() => run(() => api.plannerDisconnect(id, l.boardId))}>Disconnect</button>
            </div>
            {l.paused ? (
              <div className="planner-paused">Updates have stopped.
                <button type="button" onClick={() => run(() => api.plannerConnect(id, l.boardId, l.events))}>Connect again</button>
              </div>
            ) : (
              <div className="planner-events">
                {PLANNER_EVENTS.map(([key, text]) => (
                  <label key={key}>
                    <input type="checkbox" checked={l.events.includes(key)}
                      onChange={e => run(() => api.plannerConnect(id, l.boardId, e.target.checked ? [...l.events, key] : l.events.filter(x => x !== key)))} />
                    {text}
                  </label>
                ))}
              </div>
            )}
          </fieldset>
        ))}
        {problem && <p className="planner-problem" role="alert">{problem}</p>}
        {boards && (open.length > 0 ? (
          <label>Connect a board
            <span className="planner-add">
              <select autoFocus value={pick} onChange={e => setPick(e.target.value)}>
                <option value="">Choose a board</option>
                {open.map(b => <option key={b.id} value={b.id}>{b.title}</option>)}
              </select>
              <button type="button" className="planner-go" disabled={!pick || busy}
                onClick={() => run(async () => { await api.plannerConnect(id, pick); setPick(''); })}>Connect</button>
            </span>
          </label>
        ) : links.length === 0 && <p className="modal-sub">You aren’t on any Planner boards yet.</p>)}
        <div className="modal-actions"><button onClick={onClose}>Done</button></div>
      </div>
    </div>
  );
}

function PlannerCreateModal({ channel, draft, onClose, flashError }) {
  const [boards, setBoards] = useState(null);
  const [boardId, setBoardId] = useState('');
  const [lists, setLists] = useState([]);
  const [listId, setListId] = useState('');
  const [title, setTitle] = useState(draft.title);
  const [description, setDescription] = useState(draft.description || '');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  const id = Number(channel.id);

  useEffect(() => {
    let live = true;
    Promise.all([api.plannerBoards(), api.plannerLinks(id)]).then(([all, here]) => {
      if (!live) return;
      const linked = here.boards.map(b => b.boardId);
      all.sort((a, b) => linked.includes(b.id) - linked.includes(a.id));
      setBoards(all);
      if (all[0]) setBoardId(all[0].id);
    }).catch(e => { if (live) { setBoards([]); setProblem(e.message); } });
    return () => { live = false; };
  }, [id]);

  useEffect(() => {
    if (!boardId) return undefined;
    let live = true;
    setLists([]); setListId('');
    api.plannerLists(boardId).then(ls => { if (live) { setLists(ls); setListId(ls[0]?.id || ''); } })
      .catch(e => { if (live) setProblem(e.message); });
    return () => { live = false; };
  }, [boardId]);

  async function create() {
    setBusy(true); setProblem('');
    try {
      const made = await api.plannerCreate(id, { boardId, listId, title, description, messageId: draft.messageId });
      if (made.warning) flashError(made.warning);
      onClose();
    } catch (e) { setProblem(e.message); setBusy(false); }
  }

  const ready = title.trim() && listId && !busy;
  return (
    <div className="modal-backdrop" onClick={onClose}>
      <form className="modal planner-modal" role="dialog" aria-modal="true" aria-labelledby="planner-new" onClick={e => e.stopPropagation()}
        onKeyDown={e => { if (e.key === 'Escape') onClose(); }}
        onSubmit={e => { e.preventDefault(); if (ready) create(); }}>
        <h3 id="planner-new">Create a Planner card</h3>
        <p className="modal-sub">{draft.messageId ? 'The card links back to this message.' : 'The new card is posted in this conversation.'}</p>
        {boards && boards.length === 0 && !problem && <p className="modal-sub">You aren’t on any Planner boards yet.</p>}
        <label>Title
          <input autoFocus value={title} maxLength={300} onChange={e => setTitle(e.target.value)} />
        </label>
        <label>Description <span className="opt">(optional)</span>
          <textarea rows={4} value={description} onChange={e => setDescription(e.target.value)} />
        </label>
        <div className="planner-where">
          <label>Board
            <select value={boardId} onChange={e => setBoardId(e.target.value)}>
              {(boards || []).map(b => <option key={b.id} value={b.id}>{b.title}</option>)}
            </select>
          </label>
          <label>List
            <select value={listId} onChange={e => setListId(e.target.value)}>
              {lists.map(l => <option key={l.id} value={l.id}>{l.title}</option>)}
            </select>
          </label>
        </div>
        {problem && <p className="planner-problem" role="alert">{problem}</p>}
        <div className="modal-actions">
          <button type="button" onClick={onClose}>Cancel</button>
          <button className="primary" disabled={!ready}>{busy ? 'Creating…' : 'Create card'}</button>
        </div>
      </form>
    </div>
  );
}

export function Icon({ name, size = 18, className }) {
  return (
    <svg className={className} width={size} height={size} viewBox="0 0 24 24" fill="none"
      stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
      <path d={ICON[name]} />
    </svg>
  );
}

export function Avatar({ user, size = 36, radius }) {
  const initials = (user?.name || '?').split(/\s+/).map(w => w[0]).slice(0, 2).join('').toUpperCase();
  return (
    <div className="avatar" style={{ width: size, height: size, background: user?.color || '#888', fontSize: size * 0.42, borderRadius: radius ?? Math.max(6, size * 0.22) }}>
      {initials}
    </div>
  );
}

// ---------- main app ----------
export default function App() {
  const [me, setMe] = useState(null);
  const [users, setUsers] = useState([]);
  const [channels, setChannels] = useState([]);
  const [browsable, setBrowsable] = useState([]);
  const [online, setOnline] = useState(new Set());
  const [activeId, setActiveId] = useState(null);
  const [listOpen, setListOpen] = useState(false);
  useEffect(() => { setListOpen(false); }, [activeId]);
  const [messages, setMessages] = useState({});
  const [thread, setThread] = useState(null);
  const [typing, setTyping] = useState({});
  const [connected, setConnected] = useState(false);
  const [search, setSearch] = useState('');
  const [searchResults, setSearchResults] = useState(null);
  const [filter, setFilter] = useState('');
  const [showNewChannel, setShowNewChannel] = useState(false);
  const [showNewDm, setShowNewDm] = useState(false);
  const [showNewWorkspace, setShowNewWorkspace] = useState(false);
  const [workspaces, setWorkspaces] = useState([]);
  const [activeWs, setActiveWs] = useState(null);
  const [directory, setDirectory] = useState([]);
  const [apps, setApps] = useState([]);
  const [cardDraft, setCardDraft] = useState(null);
  const [error, setError] = useState('');
  const [showMore, setShowMore] = useState(false);
  const [dlpPrompt, setDlpPrompt] = useState(null);
  const [archived, setArchived] = useState([]);
  const [groups, setGroups] = useState([]);
  const [emoji, setEmoji] = useState([]);
  const [saved, setSaved] = useState(new Set());
  const [elsewhere, setElsewhere] = useState([]);
  const [later, setLater] = useState({ saved: [], reminders: [], scheduled: [] });
  const [modal, setModal] = useState(null);
  const [said, setSaid] = useState('');
  const [searching, setSearching] = useState(false);
  const [huddles, setHuddles] = useState([]);
  const [ring, setRing] = useState(null);
  const [guests, setGuests] = useState([]);
  const guestPlace = place => {
    if (place.app === 'whiteboard') api.whiteboard(activeIdRef.current).then(w => inApp.open(w.url), flashError);
    else if (place.call) joinHuddle(activeIdRef.current);
    else flashError('Guests can’t open that. Ask someone here to share it in the channel.');
    return true;
  };
  const inApp = useInApp(activeId, url => openHuddleThread(url), GUEST ? guestPlace : null);

  useEffect(() => {
    askDlp = (error, attempt) => new Promise((resolve, reject) => setDlpPrompt({ error, attempt, resolve, reject }));
    return () => { askDlp = null; };
  }, []);

  const wsRef = useRef(null);
  const activeIdRef = useRef(null);
  const threadRef = useRef(null);
  const meRef = useRef(null);
  const activeWsRef = useRef(null);
  activeIdRef.current = activeId;
  threadRef.current = thread;
  meRef.current = me;
  activeWsRef.current = activeWs;
  const heldRef = useRef(new Set());
  const [ai, setAi] = useState({ on: false });
  const [aiOpen, setAiOpen] = useState(null);
  const [missed, setMissed] = useState(null);
  useEffect(() => { if (!GUEST) api.ai().then(setAi, () => {}); }, []);
  const openAi = request => { setThread(null); setAiOpen(request); };
  const namesRef = useRef([]);
  const placesRef = useRef(new Map());
  const messagesRef = useRef(messages);
  const revealRef = useRef(null);
  messagesRef.current = messages;
  const huddlesRef = useRef(huddles);
  huddlesRef.current = huddles;
  const roomsRef = useRef(new Map());

  const reachable = useMemo(() => (GUEST ? users : [...users, ...guests.filter(g => g.near)]), [users, guests]);
  const mentionable = id => [...reachable.filter(u => !(GUEST || u.is_guest) || placesRef.current.get(Number(id))?.member_ids?.map(Number).includes(Number(u.id))), ...groups.map(g => ({ id: `team-${g.id}`, name: g.handle, color: '#57534e' })), ...apps.filter(a => a.channel_id == null ? SUITE_APPS.includes(a.name) : Number(a.channel_id) === Number(id))];
  const usersById = useMemo(() => Object.fromEntries([...apps, ...directory, ...guests, ...users].map(u => [u.id, u])), [apps, directory, guests, users]);
  const knownRef = useRef(usersById);
  useEffect(() => { knownRef.current = usersById; }, [usersById]);
  const askedRef = useRef(new Map());

  const flashError = useCallback(e => {
    setError(String(e.message || e));
    setTimeout(() => setError(''), 4000);
  }, []);
  const say = useCallback((text, ms = 4000) => {
    setSaid(text);
    setTimeout(() => setSaid(s => s === text ? '' : s), ms);
  }, []);
  const loadLater = useCallback(() => api.later().then(d => {
    setLater(d);
    const ids = d.saved.map(m => m.messageId);
    setSaved(prev => new Set(ids.length < 200 ? ids : [...prev, ...ids]));
  }).catch(() => {}), []);

  // Loads the roster for a workspace. With no argument it refreshes the CURRENT
  // workspace (via ref), so existing callers keep working after a switch.
  const loadMe = useCallback(async wsId => {
    const target = wsId ?? activeWsRef.current ?? undefined;
    const d = await api.me(target);
    plannerBase = d.plannerUrl || '';
    driveBase = d.driveUrl || '';
    setMe(d.me); setUsers(d.users); setDirectory(d.directory || []); setGuests(d.guests || []); setApps(d.apps || []);
    setChannels(d.channels); setBrowsable(d.browsable); setOnline(new Set(d.online));
    setWorkspaces(d.workspaces || []); setActiveWs(d.activeWorkspace);
    setPictures(d.emoji); setEmoji(d.emoji || []); setArchived(d.archived || []); setGroups(d.groups || []); setElsewhere(d.elsewhere || []); setSaved(new Set(d.saved || []));
    namesRef.current = d.mentionNames || [d.me.name];
    return d;
  }, []);

  const meetUser = useCallback(id => {
    const key = Number(id);
    if (!key || knownRef.current[key] || Date.now() - (askedRef.current.get(key) || 0) < 30000) return;
    askedRef.current.set(key, Date.now());
    loadMe().catch(() => {});
  }, [loadMe]);

  const switchWorkspace = useCallback(async wsId => {
    if (Number(wsId) === Number(activeWsRef.current)) return;
    setThread(null); setSearchResults(null); setSearch(''); setFilter('');
    try {
      const d = await loadMe(wsId);
      const gen = d.channels.find(c => c.name === 'general') || d.channels.find(c => c.kind !== 'dm') || d.channels[0];
      setActiveId(gen ? Number(gen.id) : null);
    } catch (e) { setError(String(e.message || e)); setTimeout(() => setError(''), 4000); }
  }, [loadMe]);

  const onEvent = useCallback(ev => {
    switch (ev.type) {
      case 'hello':
        setOnline(new Set(ev.online));
        loadLater();
        api.huddles(activeWsRef.current).then(d => setHuddles(d.live), () => {});
        break;
      case 'presence':
        setOnline(prev => {
          const next = new Set(prev);
          ev.online ? next.add(ev.userId) : next.delete(ev.userId);
          return next;
        });
        break;
      case 'message.new': {
        const m = ev.message;
        const chId = Number(m.channel_id);
        meetUser(m.user_id);
        if (m.parent_id) {
          const t = threadRef.current;
          if (t && Number(m.parent_id) === t.rootId) {
            setThread(prev => prev && { ...prev, replies: [...prev.replies.filter(r => r.id !== m.id), m] });
          }
          setMessages(prev => {
            const list = prev[chId];
            if (!list) return prev;
            return { ...prev, [chId]: list.map(r => Number(r.id) === Number(m.parent_id) ? { ...r, reply_count: (r.reply_count || 0) + 1 } : r) };
          });
        } else {
          setMessages(prev => prev[chId]
            ? { ...prev, [chId]: [...prev[chId].filter(x => x.id !== m.id), m] }
            : prev);
        }
        setTyping(prev => {
          const t = { ...(prev[chId] || {}) }; delete t[m.user_id];
          return { ...prev, [chId]: t };
        });
        const isMine = Number(m.user_id) === Number(meRef.current?.id);
        const called = !isMine && mentionsAny(m.body, namesRef.current);
        if (chId === activeIdRef.current && !m.parent_id && !heldRef.current.has(chId)) {
          api.markRead(chId, m.id).catch(() => {});
        } else if (!isMine) {
          setChannels(prev => prev.map(c => Number(c.id) === chId
            ? { ...c, unread: (c.unread || 0) + 1, has_mention: c.has_mention || called }
            : c));
        }
        const place = placesRef.current.get(chId);
        const watching = chId === activeIdRef.current && document.hasFocus();
        if (!isMine && place && !watching && !isQuiet(meRef.current) && shouldTell(place, m.body, namesRef.current)) {
          const from = knownRef.current[m.user_id]?.name || m.user_name || 'New message';
          notice(place.kind === 'dm' ? from : `${from} in #${place.name}`, plainText(m.body).slice(0, 200), `m${m.id}`,
            () => revealRef.current?.({ channelId: chId, messageId: Number(m.id), parentId: m.parent_id ? Number(m.parent_id) : null, workspaceId: place.workspace_id }));
        }
        break;
      }
      case 'message.edited': {
        const m = ev.message;
        const chId = Number(m.channel_id);
        setMessages(prev => prev[chId]
          ? { ...prev, [chId]: prev[chId].map(x => x.id === m.id ? m : x) }
          : prev);
        setThread(prev => prev && { ...prev, root: prev.root.id === m.id ? m : prev.root, replies: prev.replies.map(x => x.id === m.id ? m : x) });
        break;
      }
      case 'message.deleted': {
        const chId = Number(ev.channelId);
        setMessages(prev => prev[chId]
          ? { ...prev, [chId]: prev[chId].filter(x => Number(x.id) !== Number(ev.messageId)) }
          : prev);
        setThread(prev => prev && { ...prev, replies: prev.replies.filter(x => Number(x.id) !== Number(ev.messageId)) });
        break;
      }
      case 'huddle':
        ev.huddle.here.forEach(meetUser);
        setHuddles(prev => putHuddle(prev, ev.huddle));
        setRing(r => (r && ringOver(r, ev.huddle, meRef.current?.id) ? null : r));
        break;
      case 'huddle.ring': {
        const place = placesRef.current.get(ev.huddle.channelId);
        if (!shouldRing(meRef.current, putHuddle(huddlesRef.current, ev.huddle), place, isQuiet(meRef.current))) break;
        setRing({ ...ev, at: Date.now() });
        notice(`${ev.from.name} invites you to a huddle`, place?.kind === 'dm' ? 'Join from Chat' : `In #${place?.name || 'a channel'}`, `h${ev.huddle.id}`, () => {});
        break;
      }
      case 'app.item':
        window.dispatchEvent(new CustomEvent(ITEM_CHANGED, { detail: ev.item }));
        break;
      case 'planner.card':
        window.dispatchEvent(new CustomEvent(CARD_CHANGED, { detail: ev.cardId }));
        break;
      case 'typing': {
        const chId = Number(ev.channelId);
        setTyping(prev => ({ ...prev, [chId]: { ...(prev[chId] || {}), [ev.userId]: Date.now() } }));
        break;
      }
      case 'me.changed':
        setMe(ev.me);
        break;
      case 'user.status':
        for (const set of [setUsers, setGuests]) set(prev => prev.map(u => Number(u.id) === ev.userId ? { ...u, status_emoji: ev.status_emoji, status_text: ev.status_text, status_until: ev.status_until } : u));
        break;
      case 'channel.mine':
        setChannels(prev => prev.map(c => Number(c.id) === ev.channelId ? { ...c, notify: ev.notify, starred: ev.starred } : c));
        break;
      case 'channel.read':
        setChannels(prev => prev.map(c => Number(c.id) === ev.channelId ? { ...c, unread: ev.unread, has_mention: ev.unread ? c.has_mention : false } : c));
        break;
      case 'later.changed':
        loadLater();
        break;
      case 'reminder.due': {
        const text = ev.note || (ev.message ? `${ev.message.author}: ${plainText(ev.message.body)}` : 'A message that was deleted');
        say(`Reminder: ${text.slice(0, 140)}`, 10000);
        notice('Reminder', text.slice(0, 200), `r${ev.id}`, () => ev.message
          ? revealRef.current?.({ channelId: ev.message.channelId, messageId: ev.message.id, parentId: ev.message.parentId, workspaceId: ev.message.workspaceId })
          : setModal({ kind: 'later' }));
        break;
      }
      case 'groups.changed':
      case 'emoji.changed':
        if (Number(ev.workspaceId) === Number(activeWsRef.current)) loadMe().catch(() => {});
        break;
      case 'channel.changed':
      case 'channel.created':
      case 'channel.invited':
      case 'channel.removed':
        loadMe().catch(() => {});
        api.huddles(activeWsRef.current).then(d => setHuddles(d.live), () => {});
        break;
      case 'app.updated':
        setApps(prev => [...prev.filter(a => Number(a.id) !== Number(ev.app.id)), ev.app]);
        break;
      case 'member.joined':
        setChannels(prev => prev.map(c => Number(c.id) === Number(ev.channelId)
          ? { ...c, member_count: (c.member_count || 0) + 1, member_ids: [...(c.member_ids || []), ev.userId] }
          : c));
        meetUser(ev.userId);
        break;
    }
  }, [loadMe, meetUser, loadLater, say]);

  // Deep link from suite search: /?ws=<id>&channel=<id>&msg=<id>[&thread=<root id>].
  // From Phone's call history: /?dm=<email> opens a direct message with that person.
  useEffect(() => {
    let ws;
    const link = new URLSearchParams(location.search);
    loadMe(Number(link.get('ws')) || undefined).then(d => {
      const linked = [...d.channels, ...(d.archived || [])].find(c => Number(c.id) === Number(link.get('channel')));
      const general = linked || d.channels.find(c => c.name === 'general') || d.channels[0];
      if (linked && Number(link.get('msg') || link.get('thread'))) {
        revealRef.current?.({ channelId: Number(linked.id), messageId: Number(link.get('msg')) || null, parentId: Number(link.get('thread')) || null });
      } else if (general) setActiveId(Number(general.id));
      const dmEmail = (link.get('dm') || '').toLowerCase();
      const dmUser = dmEmail && [...(d.directory || []), ...(d.users || [])].find(u => (u.email || '').toLowerCase() === dmEmail);
      if (dmUser && Number(dmUser.id) !== Number(d.me?.id)) openDm(Number(dmUser.id));
      ws = connectWs(onEvent, setConnected);
      wsRef.current = ws;
    }).catch(flashError);
    return () => ws?.close();
  }, []); // eslint-disable-line

  useEffect(() => {
    const t = setInterval(() => {
      setTyping(prev => {
        const now = Date.now();
        const next = {};
        for (const [ch, m] of Object.entries(prev)) {
          next[ch] = Object.fromEntries(Object.entries(m).filter(([, ts]) => now - ts < 4000));
        }
        return next;
      });
    }, 1500);
    return () => clearInterval(t);
  }, []);

  useEffect(() => {
    if (!activeId) return;
    heldRef.current.clear();
    setThread(null);
    setMissed(null);
    const unread = channels.find(c => Number(c.id) === activeId)?.unread || 0;
    const seen = r => { if (unread >= MANY_MISSED && activeIdRef.current === activeId) setMissed({ channelId: activeId, n: unread, after: r.was }); };
    if (!messages[activeId]) {
      api.messages(activeId).then(list => {
        setMessages(prev => ({ ...prev, [activeId]: list }));
        const last = list[list.length - 1];
        if (last) api.markRead(activeId, last.id).then(seen, () => {});
      }).catch(flashError);
    } else {
      const list = messages[activeId];
      const last = list[list.length - 1];
      if (last) api.markRead(activeId, last.id).then(seen, () => {});
    }
    setChannels(prev => prev.map(c => Number(c.id) === activeId ? { ...c, unread: 0, has_mention: false } : c));
  }, [activeId]); // eslint-disable-line

  const openThread = useCallback(async root => {
    const replies = await api.messages(Number(root.channel_id), { parent: root.id }).catch(() => []);
    setThread({ rootId: Number(root.id), channelId: Number(root.channel_id), root, replies });
  }, []);

  const reveal = useCallback(async ({ channelId, messageId, parentId, workspaceId }) => {
    const id = Number(channelId), at = Number(parentId || messageId);
    try {
      if (workspaceId && Number(workspaceId) !== Number(activeWsRef.current)) await loadMe(Number(workspaceId));
      let list = messagesRef.current[id] || await api.messages(id);
      for (let i = 0; i < 40 && list.length && Number(list[0].id) > at; i++) {
        const older = await api.messages(id, { before: list[0].id });
        if (!older.length) break;
        list = [...older, ...list];
      }
      const have = new Set(list.map(m => Number(m.id)));
      setMessages(prev => ({ ...prev, [id]: [...list, ...(prev[id] || []).filter(m => !have.has(Number(m.id)))] }));
      setActiveId(id);
      const root = list.find(m => Number(m.id) === at);
      if (!root) { flashError('That message isn’t here any more.'); return; }
      setTimeout(() => {
        if (parentId) openThread(root);
        const el = document.getElementById(`msg-${at}`);
        el?.scrollIntoView({ block: 'center' });
        el?.classList.add('found');
        setTimeout(() => el?.classList.remove('found'), 2500);
      }, 120);
    } catch (e) { flashError(e); }
  }, [loadMe, openThread, flashError]);
  revealRef.current = reveal;

  const pickChannel = useCallback(id => {
    if (id === activeIdRef.current && heldRef.current.delete(id)) {
      const list = messagesRef.current[id] || [];
      if (list.length) api.markRead(id, list[list.length - 1].id).catch(() => {});
    }
    setActiveId(id);
  }, []);

  const openDm = useCallback(async who => {
    try {
      const ch = Array.isArray(who) ? await api.openGroup(who, activeWsRef.current) : await api.openDm(who, activeWsRef.current);
      await loadMe();
      pickChannel(Number(ch.id));
    } catch (e) { flashError(e); }
  }, [loadMe, flashError, pickChannel]);

  const joinHuddle = useCallback(async channelId => {
    setRing(r => (r?.huddle.channelId === Number(channelId) ? null : r));
    try {
      const { url, huddle } = await api.huddle(channelId);
      roomsRef.current.set(bare(url), huddle);
      setHuddles(prev => putHuddle(prev, huddle));
      inApp.open(url);
    } catch (e) { flashError(e); }
  }, [inApp.open, flashError]);

  const canvasFrame = useRef(null);
  const [canvasAsk, setCanvasAsk] = useState(null);
  useEffect(() => {
    const onMessage = e => {
      const ask = canvasRequest(e, [canvasFrame.current, ...inApp.frames.current.values()]);
      if (!ask) return;
      const workspaceId = placesRef.current.get(ask.channelId)?.workspace_id;
      if (ask.type === 'thread') {
        if (matchMedia('(max-width: 900px)').matches) inApp.dispatch({ type: 'hide' });
        reveal({ channelId: ask.channelId, messageId: ask.messageId, parentId: ask.messageId, workspaceId });
      } else setCanvasAsk({ ...ask, reply: messageId => e.source?.postMessage({ type: 'synergy:commented', id: ask.id, messageId }, e.origin) });
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, [inApp.frames, inApp.dispatch, reveal]);

  function openHuddleThread(url) {
    const h = roomsRef.current.get(bare(url)) || huddles.find(x => x.here.includes(Number(me?.id)));
    if (h?.messageId) reveal({ channelId: h.channelId, messageId: h.messageId, parentId: h.messageId, workspaceId: placesRef.current.get(h.channelId)?.workspace_id });
  }

  const openPlanner = useCallback(async () => {
    try {
      const ch = await api.plannerDm();
      await loadMe(Number(ch.workspaceId));
      setActiveId(Number(ch.id));
    } catch (e) { flashError(e); }
  }, [loadMe, flashError]);

  const pickDm = useCallback(async who => {
    setShowNewDm(false);
    setThread(null); setSearchResults(null); setSearch('');
    await openDm(who);
  }, [openDm]);

  const active = channels.find(c => Number(c.id) === activeId) || archived.find(c => Number(c.id) === activeId);
  useEffect(() => { loadLater(); }, [loadLater]);

  const huddleKit = { Avatar, Icon, join: joinHuddle, invite: huddle => setModal({ kind: 'huddle-invite', huddleId: huddle.id }) };
  const tools = {
    saved,
    huddles,
    huddleKit,
    pin: m => api.pin(m.id, !m.pinned).catch(flashError),
    save: m => {
      const on = !saved.has(Number(m.id));
      api.save(m.id, on).then(() => say(on ? 'Saved for later' : 'Removed from Later'), flashError);
    },
    remind: m => setModal({ kind: 'remind', message: m }),
    unread: m => {
      const id = Number(m.channel_id);
      heldRef.current.add(id);
      api.markUnread(id, Number(m.id)).then(() => say('Marked as unread'), e => { heldRef.current.delete(id); flashError(e); });
    },
  };

  const channelLabel = useCallback(c => {
    if (!c) return '';
    if (c.kind !== 'dm') return c.name;
    const others = (c.member_ids || []).map(Number).filter(id => id !== Number(me?.id));
    return others.map(id => usersById[id]?.name).filter(Boolean).join(', ') || 'Direct message';
  }, [me, usersById]);

  function goHome() {
    setThread(null); setSearchResults(null); setSearch('');
    const gen = channels.find(c => c.name === 'general') || channels.find(c => c.kind !== 'dm') || channels[0];
    if (gen) setActiveId(Number(gen.id));
  }
  function goActivity() {
    setThread(null); setSearchResults(null); setSearch('');
    const told = channels.filter(c => c.notify !== 'off');
    const hit = told.find(c => c.has_mention) || told.find(c => c.unread);
    if (hit) setActiveId(Number(hit.id));
    else say('You’re all caught up');
  }
  async function doSearch(q) {
    setSearch(q);
    if (q.trim().length < 2) { setSearchResults(null); return; }
    try { setSearchResults(await api.search(q, activeWsRef.current)); } catch { /* noop */ }
  }

  // Tell the suite header's Copilot which conversation is open, so "summarize this" knows.
  useEffect(() => {
    const bar = document.querySelector('synergy-app-bar');
    if (!bar) return;
    bar.setAttribute('context', activeId ? new URLSearchParams({ ...(activeWs ? { ws: String(activeWs) } : {}), channel: String(activeId) }).toString() : '');
  }, [activeId, activeWs]);

  const activeWorkspace = workspaces.find(w => Number(w.id) === Number(activeWs));
  const wsName = activeWorkspace?.name || 'SynergyChat';

  if (!me) return <div className="boot">Loading SynergyChat…</div>;

  placesRef.current = new Map([...channels.map(c => ({ ...c, workspace_id: activeWs })), ...elsewhere].map(c => [Number(c.id), c]));
  const publicChannels = channels.filter(c => c.kind !== 'dm' && !c.starred);
  const isGroup = c => c.kind === 'dm' && (c.member_ids || []).length > 2;
  const dmWith = u => channels.find(c => c.kind === 'dm' && !isGroup(c) && (c.member_ids || []).map(Number).includes(Number(u.id)));
  const waiting = later.reminders.filter(r => r.due).length + later.scheduled.filter(s => s.state === 'failed').length;
  const f = filter.trim().toLowerCase();
  const busyTalking = inHuddle(huddles);
  const shownChannels = f ? publicChannels.filter(c => c.name.toLowerCase().includes(f)) : publicChannels;
  const plannerApp = !GUEST && apps.find(a => a.channel_id == null && a.name === 'Planner');
  const dmUsers = [...(plannerApp ? [plannerApp] : []), ...reachable.filter(u => Number(u.id) !== Number(me.id))];
  const dmChannelUserIds = new Set(
    channels.filter(c => c.kind === 'dm' && !isGroup(c))
      .flatMap(c => (c.member_ids || []).map(Number))
      .filter(id => id !== Number(me.id)));
  const shownDmUsers = (f ? dmUsers.filter(u => u.name.toLowerCase().includes(f)) : dmUsers).filter(u => !dmWith(u)?.starred);
  const matches = c => !f || channelLabel(c).toLowerCase().includes(f);
  const sideItem = c => {
    const off = c.notify === 'off';
    return (
      <button key={c.id}
        className={`side-item ${Number(c.id) === activeId ? 'active' : ''} ${c.unread && !off ? 'unread' : ''} ${off ? 'off' : ''}`}
        onClick={() => pickChannel(Number(c.id))}>
        <span className="side-ic">{c.kind === 'dm' ? (isGroup(c) ? <span className="group-count">{c.member_ids.length - 1}</span> : <Avatar user={usersById[c.member_ids.map(Number).find(id => id !== Number(me.id))]} size={20} radius={5} />)
          : c.kind === 'private' ? <Icon name="lock" size={15} /> : <span className="hashmark">#</span>}</span>
        <span className="side-label">{channelLabel(c)}</span>
        {huddleIn(huddles, c.id) && <span className="side-huddle" title="Huddle happening now"><Icon name="headphones" size={13} />{huddleIn(huddles, c.id).here.length || ''}</span>}
        {c.unread > 0 && !off && <span className={`badge ${c.has_mention ? 'mention-badge' : ''}`}>{c.unread}</span>}
      </button>
    );
  };
  const starred = channels.filter(c => c.starred && matches(c));

  return (
    <div className={`shell ${GUEST ? `guest-shell ${listOpen ? 'list-open' : ''}` : ''} ${inApp.state.shown ? 'with-app' : ''} ${inApp.state.full ? 'app-full' : ''} ${thread ? 'with-thread' : ''}`} onClickCapture={inApp.onClickCapture}>
      {/* top bar */}
      <div className="topbar">
        <div className="topbar-left" />
        <div className="topbar-search">
          <Icon name="search" size={15} />
          <input
            placeholder={`Search ${wsName}`}
            value={search}
            onChange={e => doSearch(e.target.value)}
            onFocus={() => setSearching(true)}
            onBlur={() => setSearching(false)}
          />
          {searching && !searchResults && (
            <div className="search-drop search-help">
              <div className="search-drop-head">Narrow it down</div>
              {[['from:', 'a person, or from:me'], ['in:', 'a channel'], ['has:file', 'or has:link, has:pin'], ['after:', '2027-01-31, or before: and on:']].map(([key, what]) => (
                <div key={key} className="search-hit" onMouseDown={e => { e.preventDefault(); doSearch(`${search.trim()} ${key}`.trim()); }}><b>{key}</b> {what}</div>
              ))}
            </div>
          )}
          {searchResults && (
            <div className="search-drop">
              {ai.on && <div className="search-hit ask-hit" onMouseDown={() => { const question = search.trim(); setSearchResults(null); setSearch(''); openAi({ question }); }}>
                <Icon name="spark" size={15} /> <span>Ask AI: “{search.trim()}”</span>
              </div>}
              <div className="search-drop-head">{searchResults.length} result{searchResults.length === 1 ? '' : 's'}</div>
              {searchResults.length === 0 && <div className="search-empty">No messages found</div>}
              {searchResults.map(r => (
                <div key={r.id} className="search-hit" onMouseDown={() => { setSearchResults(null); setSearch(''); reveal({ channelId: r.channel_id, messageId: r.id, parentId: r.parent_id }); }}>
                  <div className="hit-meta">{r.kind === 'dm' ? 'Direct message' : `#${r.channel_name}`} · {usersById[r.user_id]?.name}</div>
                  <div className="hit-body">{plainText(r.body).slice(0, 110)}</div>
                </div>
              ))}
            </div>
          )}
        </div>
        <div className="topbar-right">
          <span className={connected ? 'conn ok' : 'conn'} title={connected ? 'Connected' : 'Reconnecting…'} />
        </div>
      </div>

      <InAppBar inApp={inApp} Icon={Icon} />

      <div className="body">
        {/* far-left workspace switcher */}
        <nav className="ws-rail">
          {workspaces.map(w => (
            <button
              key={w.id}
              className={`ws-tile ${Number(w.id) === Number(activeWs) ? 'active' : ''}`}
              title={w.name}
              onClick={() => switchWorkspace(w.id)}
            >
              {(w.name[0] || '?').toUpperCase()}
            </button>
          ))}
          {!GUEST && <button className="ws-tile add" title="Add a workspace" onClick={() => setShowNewWorkspace(true)}><Icon name="plus" size={18} /></button>}
        </nav>

        {/* nav rail */}
        <nav className="nav-rail">
          <button className="nav-item active" onClick={goHome}><span className="nav-ic"><Icon name="home" /></span>Home</button>
          <button className="nav-item" onClick={() => {
            setThread(null); setSearchResults(null); setSearch('');
            const dms = channels.filter(c => c.kind === 'dm');
            const t = dms.find(c => c.unread) || dms[0];
            if (t) { setActiveId(Number(t.id)); }
            else { setShowNewDm(true); }
          }}><span className="nav-ic"><Icon name="dm" /></span>DMs</button>
          <button className="nav-item" onClick={goActivity}><span className="nav-ic"><Icon name="bell" /></span>Activity</button>
          <button className="nav-item" onClick={() => { loadLater(); setModal({ kind: 'later' }); }}>
            <span className="nav-ic"><Icon name="clock" /></span>Later{waiting > 0 && <span className="badge nav-badge">{waiting}</span>}</button>
          <div className="nav-more-wrap">
            <button className="nav-item" onClick={() => setShowMore(s => !s)}><span className="nav-ic"><Icon name="more" /></span>More</button>
            {showMore && (
              <div className="nav-more-menu" onMouseLeave={() => setShowMore(false)}>
                {!GUEST && <>
                <button onClick={() => { setShowMore(false); inApp.open(`${suiteBase('social')}/`, 'Social'); }}>Post to social media</button>
                <button onClick={() => { setShowMore(false); setShowNewChannel(true); }}>Create a channel</button>
                <button onClick={() => { setShowMore(false); setShowNewWorkspace(true); }}>Create a workspace</button>
                <button onClick={() => { setShowMore(false); inApp.open(DRIVE_BASE); }}>Open SynergyDrive</button>
                <button onClick={() => { setShowMore(false); inApp.open(MEET_BASE); }}>Open SynergyMeet</button>
                </>}
                <button onClick={() => { setShowMore(false); setShowNewDm(true); }}>New direct message</button>
                <button onClick={() => { setShowMore(false); setModal({ kind: 'status' }); }}>Your status and notifications</button>
                {GUEST ? <button onClick={() => { setShowMore(false); if (confirm('Sign out? You’ll need a new link to come back.')) api.guestSignOut().then(() => location.reload(), flashError); }}>Sign out</button> : <>
                <button onClick={() => { setShowMore(false); setModal({ kind: 'teams' }); }}>Teams to mention</button>
                <button onClick={() => { setShowMore(false); setModal({ kind: 'emoji' }); }}>Custom emoji</button>
                </>}
                <button onClick={() => { setShowMore(false); setModal({ kind: 'archived' }); }}>Archived channels</button>
              </div>
            )}
          </div>
          <div className="nav-spacer" />
          <button className="nav-me" aria-label="Your status and notifications" title={`${me.name}${me.status_text ? `: ${me.status_text}` : ''}${isQuiet(me) ? ' (do not disturb)' : ''}`} onClick={() => setModal({ kind: 'status' })}><Avatar user={me} size={30} radius={9} /><span className={`nav-me-dot ${online.has(Number(me.id)) ? 'on' : ''}`} /></button>
        </nav>

        {/* channel sidebar */}
        <aside className="sidebar" onClick={e => { if (e.target.closest('.side-item')) setListOpen(false); }}>
          <div className="ws-header">
            <div className="ws-name">{wsName} <Icon name="caret" size={16} /></div>
            <button className="ws-compose" title="New message" onClick={() => setShowNewDm(true)}><Icon name="compose" size={18} /></button>
          </div>

          <div className="conv-filter">
            <input placeholder="Find a conversation" value={filter} onChange={e => setFilter(e.target.value)} />
          </div>

          <div className="rail-links">
            <div className="rail-link" role="button" tabIndex={0} title="Huddles in your conversations"
              onClick={() => setModal({ kind: 'huddles' })}
              onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setModal({ kind: 'huddles' }); } }}>
              <span className="rail-ic"><Icon name="headphones" size={17} /></span>Huddles{huddles.length > 0 && <span className="side-huddle">{huddles.length}</span>}</div>
            {!GUEST && <div className="rail-link" role="button" tabIndex={0} title="Your files in SynergyDrive"
              onClick={() => inApp.open(DRIVE_BASE)}
              onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); inApp.open(DRIVE_BASE); } }}>
              <span className="rail-ic"><Icon name="files" size={17} /></span>Files</div>}
          </div>

          <div className="side-scroll">
            {starred.length > 0 && (
              <div className="side-section">
                <div className="side-head"><span>Starred</span></div>
                {starred.map(sideItem)}
              </div>
            )}
            <div className="side-section">
              <div className="side-head">
                <span>Channels</span>
                {!GUEST && <button className="side-add" title="Add channels" onClick={() => setShowNewChannel(true)}><Icon name="plus" size={15} /></button>}
              </div>
              {shownChannels.map(sideItem)}
              {(f ? browsable.filter(c => c.name.toLowerCase().includes(f)) : browsable).map(c => (
                <button key={c.id} className="side-item browse" onClick={async () => {
                  try { await api.joinChannel(c.id); await loadMe(); setActiveId(Number(c.id)); } catch (e) { flashError(e); }
                }}>
                  <span className="side-ic"><span className="hashmark">#</span></span>
                  <span className="side-label">{c.name}</span>
                  <span className="join-hint">Join</span>
                </button>
              ))}
              {!GUEST && <button className="side-item add-row" onClick={() => setShowNewChannel(true)}>
                <span className="side-ic"><Icon name="plus" size={15} /></span>
                <span className="side-label">Add channels</span>
              </button>}
            </div>

            <div className="side-section dm-anchor">
              <div className="side-head"><span>Direct messages</span>
                <button className="side-add" title="New direct message" onClick={() => setShowNewDm(true)}><Icon name="plus" size={15} /></button>
              </div>
              {channels.filter(c => isGroup(c) && !c.starred && matches(c)).map(sideItem)}
              {shownDmUsers.map(u => {
                const dm = dmWith(u);
                const off = dm?.notify === 'off';
                return (
                  <button key={u.id}
                    className={`side-item dm ${dm && Number(dm.id) === activeId ? 'active' : ''} ${dm?.unread && !off ? 'unread' : ''} ${off ? 'off' : ''}`}
                    onClick={() => u.is_app ? openPlanner() : openDm(Number(u.id))}>
                    <span className="side-ic"><Avatar user={u} size={20} radius={5} />{!u.is_app && <span className={`presence ${online.has(Number(u.id)) ? 'on' : ''}`} />}</span>
                    <span className="side-label">{u.name}{Number(u.id) === Number(me.id) ? ' (you)' : ''}</span>
                    <StatusMark user={u} />
                    {busyTalking.has(Number(u.id)) && <span className="side-huddle" title="In a huddle"><Icon name="headphones" size={13} /></span>}
                    {u.is_app && <span className="msg-app">App</span>}
                    <GuestTag user={u} />
                    {dm?.unread > 0 && !off && <span className="badge">{dm.unread}</span>}
                  </button>
                );
              })}
            </div>
          </div>
        </aside>

        {/* main */}
        <main className="main">
          {active ? (
            <ChannelView
              key={active.id}
              channel={active}
              onTemplate={async id => { try { setModal({ kind: 'template', draft: await api.templateFrom(id) }); } catch (e) { flashError(e); } }}
              label={channelLabel(active)}
              onList={() => setListOpen(true)}
              online={online}
              me={me}
              users={reachable}
              mentionable={mentionable(active.id)}
              directory={directory}
              usersById={usersById}
              messages={messages[Number(active.id)] || []}
              setMessages={setMessages}
              typing={typing[Number(active.id)] || {}}
              onTyping={() => wsRef.current?.typing(Number(active.id))}
              onOpenThread={openThread}
              onCreateCard={draft => setCardDraft({ ...draft, channel: active })}
              onInvite={async uid => { try { await api.invite(active.id, uid); } catch (e) { flashError(e); } }}
              onGone={() => { loadMe().catch(() => {}); }}
              onGuests={() => setModal({ kind: 'guests', channel: active })}
              flashError={flashError}
              tools={tools}
              say={say}
              onReveal={reveal}
              onOpenApp={inApp.open}
              canvasFrame={canvasFrame}
              missed={ai.on && missed?.channelId === activeId ? missed : null}
              onMissedDone={() => setMissed(null)}
              onAi={ai.on ? catchUp => openAi({ catchUp, channelId: activeId, after: missed?.channelId === activeId ? missed.after : undefined }) : null}
              huddle={huddleIn(huddles, active.id)}
              onHuddle={() => joinHuddle(Number(active.id))}
            />
          ) : <div className="empty">Select a channel to get started</div>}
        </main>

        {thread && (
          <ThreadPanel
            thread={thread}
            channel={channels.find(c => Number(c.id) === thread.channelId)}
            label={channelLabel(channels.find(c => Number(c.id) === thread.channelId))}
            me={me}
            users={users}
            mentionable={mentionable(thread.channelId)}
            usersById={usersById}
            onClose={() => setThread(null)}
            onCreateCard={draft => setCardDraft({ ...draft, channel: channels.find(c => Number(c.id) === thread.channelId) })}
            flashError={flashError}
            tools={tools}
            say={say}
            ai={ai}
            onReveal={reveal}
          />
        )}
        {!thread && aiOpen && ai.on && (
          <AiPanel
            ai={ai}
            request={aiOpen}
            channel={channels.find(c => Number(c.id) === activeId)}
            label={channelLabel(channels.find(c => Number(c.id) === activeId))}
            workspaceId={activeWs}
            onClose={() => setAiOpen(null)}
            onReveal={s => { if (matchMedia('(max-width: 1100px)').matches) setAiOpen(null); reveal(s); }}
          />
        )}
        <InAppPanel inApp={inApp} Icon={Icon} />
      </div>

      {canvasAsk && <CanvasCommentModal ask={canvasAsk} users={mentionable(canvasAsk.channelId)} flashError={flashError}
        onDone={sent => {
          canvasAsk.reply(sent ? String(sent.id) : null);
          setCanvasAsk(null);
          if (sent) openThread(sent);
        }} />}
      {cardDraft && <PlannerCreateModal channel={cardDraft.channel} draft={cardDraft} onClose={() => setCardDraft(null)} flashError={flashError} />}

      {showNewDm && (
        <NewDmModal
          people={reachable}
          existingDmUserIds={dmChannelUserIds}
          me={me}
          onClose={() => setShowNewDm(false)}
          onPick={pickDm}
        />
      )}
      {showNewChannel && (
        <NewChannelModal
          people={users} me={me} workspaceId={activeWsRef.current} workspaceName={wsName} guarded={sendGuarded}
          onClose={() => setShowNewChannel(false)}
          onMade={async ch => { await loadMe(); setActiveId(Number(ch.id)); }}
        />
      )}
      {modal?.kind === 'template' && (
        <TemplateEditor
          draft={modal.draft} people={users} me={me} workspaceId={activeWsRef.current} workspaceName={wsName} guarded={sendGuarded}
          onClose={() => setModal(null)} onSaved={() => setModal(null)}
        />
      )}

      {showNewWorkspace && (
        <NewWorkspaceModal
          onClose={() => setShowNewWorkspace(false)}
          onCreate={async name => {
            try {
              const ws = await api.createWorkspace(name);
              await switchWorkspace(ws.id);
              setShowNewWorkspace(false);
            } catch (e) { flashError(e); }
          }}
        />
      )}

      {dlpPrompt && (
        <DlpDialog
          prompt={dlpPrompt}
          onDone={(msg, err) => {
            setDlpPrompt(null);
            if (err) dlpPrompt.reject(err); else dlpPrompt.resolve(msg);
          }}
        />
      )}

      {modal?.kind === 'guests' && <GuestsModal channel={modal.channel} label={channelLabel(modal.channel)} onClose={() => setModal(null)} onChanged={() => loadMe().catch(() => {})} />}
      {modal?.kind === 'huddles' && <HuddlesModal huddles={huddles} workspaceId={activeWs} places={placesRef.current} labelOf={channelLabel} me={me} usersById={usersById} kit={huddleKit}
        onClose={() => setModal(null)} onReveal={reveal} onMeet={GUEST ? null : () => { setModal(null); inApp.open(MEET_BASE); }} />}
      {modal?.kind === 'huddle-invite' && huddles.some(h => h.id === modal.huddleId) && (() => {
        const huddle = huddles.find(h => h.id === modal.huddleId);
        const channel = channels.find(c => Number(c.id) === huddle.channelId);
        return <InviteModal huddle={huddle} channel={channel} label={channelLabel(channel)} me={me} usersById={usersById} kit={huddleKit} onClose={() => setModal(null)} say={say} />;
      })()}
      {ring && <RingCard ring={ring} place={placesRef.current.get(ring.huddle.channelId)} label={placesRef.current.get(ring.huddle.channelId)?.name} caller={usersById[ring.from.id]} kit={huddleKit}
        onJoin={() => joinHuddle(ring.huddle.channelId)} onClose={() => setRing(null)} />}
      {modal?.kind === 'later' && <LaterModal later={later} onClose={() => setModal(null)} onReveal={reveal} onRemind={() => setModal({ kind: 'remind' })} onChanged={loadLater} />}
      {modal?.kind === 'status' && <StatusModal me={me} onClose={() => setModal(null)} onSaved={setMe} />}
      {modal?.kind === 'teams' && <TeamsModal groups={groups} people={users} me={me} workspaceId={activeWs} onClose={() => setModal(null)} onChanged={() => loadMe()} />}
      {modal?.kind === 'emoji' && <EmojiModal emoji={emoji} me={me} workspaceId={activeWs} onClose={() => setModal(null)} onChanged={() => loadMe()} />}
      {modal?.kind === 'archived' && <ArchivedModal channels={archived} onClose={() => setModal(null)} onOpen={id => { setModal(null); pickChannel(id); }} />}
      {modal?.kind === 'remind' && (
        <WhenModal title="Remind me" action="Set reminder" short needsNote={!modal.message}
          about={modal.message && `${usersById[modal.message.user_id]?.name || ''}: ${plainText(modal.message.body).slice(0, 140)}`}
          onClose={() => setModal(null)}
          onPick={async (at, note) => {
            await api.remind({ at, note, messageId: modal.message ? Number(modal.message.id) : undefined });
            setModal(null); say(`I’ll remind you ${fmtWhen(at)}`);
          }} />
      )}

      {said && <div className="toast ok" role="status">{said}</div>}
      {error && <div className="toast" role="alert">{error}</div>}
    </div>
  );
}

// ---------- data loss prevention ----------
// The server refuses a message that matches the organization's DLP rules: a block can't be
// sent at all, a warning can be sent anyway with a reason. sendGuarded runs a send or an edit
// (attempt takes the override) and, when it's refused, asks through the dialog App renders.
// It resolves with the saved message, or null when the person gives up.
let askDlp = null;

async function sendGuarded(attempt) {
  try {
    return await attempt();
  } catch (e) {
    if (!e.dlp || !askDlp) throw e;
    return askDlp(e, attempt);
  }
}

function DlpDialog({ prompt, onDone }) {
  const [refusal, setRefusal] = useState(prompt.error);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const d = refusal.dlp;
  const warn = d.action === 'warn';

  async function sendAnyway() {
    setBusy(true);
    try {
      onDone(await prompt.attempt({ justification: reason.trim() }));
    } catch (e) {
      if (e.dlp) { setRefusal(e); setBusy(false); } else onDone(null, e);
    }
  }

  return (
    <div className="modal-backdrop" onClick={() => onDone(null)}>
      <div className="modal dlp-modal" role="alertdialog" aria-labelledby="dlp-title" onClick={e => e.stopPropagation()}>
        <h3 id="dlp-title">{warn ? 'Check before sending' : 'This message can’t be sent'}</h3>
        <p className="modal-sub">{refusal.message}</p>
        {d.matches?.length > 0 && (
          <ul className="dlp-matches">
            {d.matches.map(m => <li key={m.type}>{m.name}{m.count > 1 ? ` (${m.count})` : ''}</li>)}
          </ul>
        )}
        {d.outside?.length > 0 && (
          <p className="dlp-outside">Outside your organization: {d.outside.join(', ')}</p>
        )}
        {warn && (
          <label>Reason for sending anyway
            <input autoFocus value={reason} onChange={e => setReason(e.target.value)} maxLength={500}
              placeholder="e.g. The customer asked for this"
              onKeyDown={e => { if (e.key === 'Enter' && reason.trim() && !busy) sendAnyway(); }} />
          </label>
        )}
        <div className="modal-actions">
          <button onClick={() => onDone(null)}>{warn ? 'Cancel' : 'OK'}</button>
          {warn && <button className="primary" disabled={!reason.trim() || busy} onClick={sendAnyway}>Send anyway</button>}
        </div>
      </div>
    </div>
  );
}

// ---------- channel view ----------
function ChannelView({ channel, label, onList, online, me, users, mentionable, directory, usersById, messages, setMessages, typing, onTyping, onOpenThread, onCreateCard, onInvite, onGone, flashError, tools, say, onReveal, onOpenApp, canvasFrame, huddle, onHuddle, missed, onMissedDone, onAi, onTemplate, onGuests }) {
  const invitable = (directory && directory.length ? directory : users);
  const outside = (channel.member_ids || []).filter(id => usersById[id]?.is_guest).length;
  const listRef = useRef(null);
  const fileRef = useRef(null);
  const [showInvite, setShowInvite] = useState(false);
  const [showMembers, setShowMembers] = useState(false);
  const inviteBtnRef = useRef(null);
  const invitePopRef = useRef(null);
  const [uploading, setUploading] = useState(false);
  const [showMenu, setShowMenu] = useState(false);
  const [showPlanner, setShowPlanner] = useState(false);
  const [showHooks, setShowHooks] = useState(false);
  const [showApps, setShowApps] = useState(false);
  const [tab, setTab] = useState('messages');
  const [files, setFiles] = useState(null);
  const chId = Number(channel.id);
  const isDm = channel.kind === 'dm';
  const isOwner = !isDm && Number(channel.created_by) === Number(me.id);
  const isGroup = isDm && (channel.member_ids || []).length > 2;
  const isArchived = !!channel.archived_at;
  const mine = b => api.channelMine(chId, b).catch(flashError);
  const myTools = { ...tools, archived: isArchived };

  async function setArchived(on) {
    setShowMenu(false);
    if (on && !confirm(`Archive #${label}? Everyone can still read it, and you can bring it back.`)) return;
    try { await api.archive(chId, on); onGone(); } catch (e) { flashError(e); }
  }

  useEffect(() => {
    if (tab !== 'files') return;
    let live = true;
    setFiles(null);
    api.channelFiles(chId).then(f => { if (live) setFiles(f); }).catch(e => { if (live) { setFiles([]); flashError(e); } });
    return () => { live = false; };
  }, [tab, chId, messages.length]);

  async function leave() {
    setShowMenu(false);
    if (!confirm(`Leave #${label}?${channel.kind === 'private' ? ' You will need an invite to come back.' : ''}`)) return;
    try { await api.leaveChannel(chId); onGone(); } catch (e) { flashError(e); }
  }

  async function remove() {
    setShowMenu(false);
    if (!confirm(`Delete #${label} and all of its messages for everyone? This can't be undone.`)) return;
    try { await api.deleteChannel(chId); onGone(); } catch (e) { flashError(e); }
  }
  const dmUser = isDm && !isGroup ? [...users, ...mentionable.filter(u => u.is_app)].find(u => (channel.member_ids || []).map(Number).includes(Number(u.id)) && Number(u.id) !== Number(me.id)) : null;

  // Open the channel's whiteboard; the first time, Chat posts its link here for everyone.
  async function openWhiteboard() {
    try { onOpenApp((await api.whiteboard(chId)).url); } catch (e) { flashError(e); }
  }

  // Upload a file to SynergyDrive, then post it as an attachment link.
  async function doUpload(file) {
    if (!file) return;
    setUploading(true);
    try {
      const f = await api.upload(chId, file);
      await sendGuarded(o => api.send(chId, f.body, undefined, o));
    } catch (e) { flashError(e); }
    finally { setUploading(false); }
  }

  // Move focus into the "Add people" list when it opens; Escape closes it and
  // hands focus back to the button that opened it.
  useEffect(() => {
    if (!showInvite) return;
    invitePopRef.current?.querySelector('button')?.focus();
    const onKey = e => {
      if (e.key !== 'Escape') return;
      setShowInvite(false);
      inviteBtnRef.current?.focus();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [showInvite]);

  useEffect(() => {
    const el = listRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [messages.length, chId]);

  async function loadOlder() {
    if (!messages.length) return;
    const older = await api.messages(chId, { before: messages[0].id }).catch(() => []);
    if (older.length) setMessages(prev => ({ ...prev, [chId]: [...older, ...prev[chId]] }));
  }

  const typingNames = Object.keys(typing).map(id => usersById[id]?.name).filter(Boolean);

  return (
    <>
      <header className="chan-header">
        <div className="chan-heading">
          {GUEST && <button type="button" className="tool-btn to-list" aria-label="All conversations" title="All conversations" onClick={onList}><Icon name="back" /></button>}
          <button className="chan-name" aria-haspopup="menu" aria-expanded={showMenu} onClick={() => setShowMenu(s => !s)}>
            {isDm
              ? <>{!dmUser?.is_app && !isGroup && <span className={`presence lg ${dmUser && online.has(Number(dmUser.id)) ? 'on' : ''}`} />}<span className="chan-label">{label}</span></>
              : <><span className="chan-ic">{channel.kind === 'private' ? <Icon name="lock" size={15} /> : '#'}</span><span className="chan-label">{label}</span></>}
            <Icon name="caret" size={15} className="chan-caret" />
          </button>
          {showMenu && (
            <div className="invite-pop chan-menu" role="menu" aria-label={`${label} options`}>
              <button type="button" role="menuitem" className="invite-row" onClick={() => { setShowMenu(false); setTab('files'); }}>
                <Icon name="files" size={15} /> Files in this {isDm ? 'conversation' : 'channel'}</button>
              {!isArchived && <>
                <button type="button" role="menuitem" className="invite-row" onClick={() => { setShowMenu(false); mine({ starred: !channel.starred }); }}>
                  <Icon name="star" size={15} /> {channel.starred ? 'Remove star' : 'Star'}</button>
                <label className="invite-row"><Icon name="bell" size={15} /> Notify me
                  <select value={channel.notify || 'mentions'} onChange={e => mine({ notify: e.target.value })}>
                    <option value="all">About every message</option>
                    <option value="mentions">{isDm ? 'As usual' : 'Only when I’m mentioned'}</option>
                    <option value="off">Never (mute)</option>
                  </select>
                </label>
              </>}
              {!GUEST && !isDm && (isOwner || outside > 0) && <button type="button" role="menuitem" className="invite-row" onClick={() => { setShowMenu(false); onGuests(); }}>
                <Icon name="at" size={15} /> Guests</button>}
              {!GUEST && !isDm && !isArchived && <button type="button" role="menuitem" className="invite-row" onClick={() => { setShowMenu(false); setShowApps(true); }}>
                <Icon name="plus" size={15} /> Add an app</button>}
              {!GUEST && !isDm && !isArchived && <button type="button" role="menuitem" className="invite-row" onClick={() => { setShowMenu(false); setShowPlanner(true); }}>
                <Icon name="planner" size={15} /> Planner boards</button>}
              {!GUEST && !isDm && !isArchived && <button type="button" role="menuitem" className="invite-row" onClick={() => { setShowMenu(false); setShowHooks(true); }}>
                <Icon name="hook" size={15} /> Agents and webhooks</button>}
              {!GUEST && !isDm && <button type="button" role="menuitem" className="invite-row" onClick={() => { setShowMenu(false); onTemplate(chId); }}>
                <Icon name="files" size={15} /> Save as a template</button>}
              {!isDm && <button type="button" role="menuitem" className="invite-row" onClick={leave}>Leave channel</button>}
              {isOwner && !channel.from_team && channel.name !== 'general' && <button type="button" role="menuitem" className="invite-row" onClick={() => setArchived(!isArchived)}>{isArchived ? 'Unarchive channel' : 'Archive channel'}</button>}
              {isOwner && <button type="button" role="menuitem" className="invite-row danger" onClick={remove}>Delete channel</button>}
            </div>
          )}
          <StatusMark user={dmUser} full />
          {isDm ? <GuestTag user={dmUser} /> : !GUEST && outside > 0 && <button type="button" className="msg-app guest-tag" title="People from outside your organization can read this channel" onClick={onGuests}>{outside} {outside === 1 ? 'guest' : 'guests'}</button>}
          {channel.topic && <div className="chan-topic">{channel.topic}</div>}
        </div>
        <div className="chan-tools">
          {onAi && <button className="tool-btn" title="AI help: catch up or ask a question" aria-label="AI help" onClick={() => onAi(false)}><Icon name="spark" /></button>}
          {!GUEST && !isDm && SYNAPSE_URL && (
            /* Start a Synapse session against this channel. A session is a
               bounded piece of work with an outcome; when it closes, its brief
               is posted back here. Deliberately a link and not an API call --
               Synapse creates the session itself, with the person already
               signed in there, so neither app needs a credential for the
               other in this direction. */
            <a
              className="members-pill"
              href={`${SYNAPSE_URL}/?channel=${channel.id}&channelName=${encodeURIComponent(label)}`}
              target="_blank"
              rel="noreferrer"
              title="Work something out in a Synapse session; the brief comes back here"
            >
              Synapse
            </a>
          )}
          {(!isDm || isGroup) && (
            <div className="invite-wrap">
              <button className="members-pill" title="Members" aria-expanded={showMembers}
                onClick={() => { setShowMembers(s => !s); setShowInvite(false); }}>
                <span className="member-dots">{(channel.member_ids || []).slice(0, 3).map(id => <span key={id}>{(usersById[id]?.name || '?')[0]}</span>)}</span>
                {channel.member_count}
              </button>
              {showMembers && (
                <div className="invite-pop">
                  <div className="invite-title">{isGroup ? 'In this conversation' : `Members of #${label}`}</div>
                  {(channel.member_ids || []).map(id => usersById[id]).filter(Boolean).map(u => (
                    <div key={u.id} className="member-row">
                      <Avatar user={u} size={22} radius={5} /> {u.name} <GuestTag user={u} />
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
          {!GUEST && isDm && dmUser?.email && !dmUser.is_guest && (
            <a className="tool-btn" title={`Call ${label}`} aria-label={`Call ${label}`}
              href={`${PHONE_BASE}/?call=${encodeURIComponent(dmUser.email)}`} target="_blank" rel="noopener"><Icon name="phone" /></a>
          )}
          {!isArchived && <button className={`tool-btn call-btn ${huddle ? 'live' : ''}`} title={huddle ? 'Join the huddle' : 'Start a huddle'} aria-label={huddle ? `Join the huddle, ${huddle.here.length} in it` : 'Start a huddle'} onClick={onHuddle}><Icon name="headphones" />{huddle && <span>{huddle.here.includes(Number(me.id)) ? 'Return' : 'Join'}{huddle.here.length ? ` · ${huddle.here.length}` : ''}</span>}</button>}
          {!isArchived && <button className="tool-btn" title="Whiteboard for this conversation" aria-label="Whiteboard" onClick={openWhiteboard}><Icon name="board" /></button>}
          {!GUEST && !isDm && !isArchived && (
            <div className="invite-wrap">
              <button ref={inviteBtnRef} className="tool-btn" title="Add people" aria-label="Add people"
                aria-expanded={showInvite} onClick={() => { setShowInvite(s => !s); setShowMembers(false); }}><Icon name="at" /></button>
              {showInvite && (
                <div className="invite-pop" ref={invitePopRef} role="group" aria-label={`Add people to #${label}`}>
                  <div className="invite-title">Add people to #{label}</div>
                  {isOwner && !channel.from_team && channel.name !== 'general' && <button type="button" className="invite-row" onClick={() => { setShowInvite(false); onGuests(); }}>
                    <Icon name="plus" size={15} /> Invite a guest from outside</button>}
                  {invitable.filter(u => !(channel.member_ids || []).map(Number).includes(Number(u.id))).map(u => (
                    <button type="button" key={u.id} className="invite-row"
                      onClick={() => { onInvite(Number(u.id)); setShowInvite(false); inviteBtnRef.current?.focus(); }}>
                      <Avatar user={u} size={22} radius={5} /> {u.name}
                    </button>
                  ))}
                  {invitable.filter(u => !(channel.member_ids || []).map(Number).includes(Number(u.id))).length === 0 &&
                    <div className="invite-empty">Everyone's already here</div>}
                </div>
              )}
            </div>
          )}
        </div>
      </header>

      <div className="tabs">
        <button className={`tab ${tab === 'messages' ? 'active' : ''}`} onClick={() => setTab('messages')}><Icon name="dm" size={15} /> Messages</button>
        <button className={`tab ${tab === 'canvas' ? 'active' : ''}`} onClick={() => setTab('canvas')}><Icon name="canvas" size={15} /> Canvas</button>
        <button className={`tab ${tab === 'files' ? 'active' : ''}`} onClick={() => setTab('files')}><Icon name="files" size={15} /> Files</button>
        <button className={`tab ${tab === 'pins' ? 'active' : ''}`} onClick={() => setTab('pins')}><Icon name="pin" size={15} /> Pins</button>
      </div>

      {tab === 'canvas' && GUEST && <GuestCanvas key={chId} channelId={chId} />}
      {tab === 'canvas' && !GUEST && <CanvasTab key={chId} channelId={chId} stamp={`${channel.archived_at}|${channel.canvas_edit}`} frameRef={canvasFrame} flashError={flashError} />}
      {tab === 'pins' && (
        <div className="msg-list files-list">
          <PinsList channelId={chId} stamp={messages.filter(m => m.pinned).length} usersById={usersById} archived={isArchived} flashError={flashError}
            onReveal={m => { setTab('messages'); onReveal(m); }} />
        </div>
      )}
      {tab === 'files' && (
        <div className="msg-list files-list">
          {files === null ? <div className="chan-intro"><p>Loading files…</p></div>
            : files.length === 0 ? <div className="chan-intro"><p>No files shared here yet. Attach one from the message box.</p></div>
            : files.map(f => (
              <a key={f.messageId} className="invite-row" data-name={f.name} href={guestUrl(chId, f.url)} target="_blank" rel="noopener noreferrer">
                <Icon name="files" size={15} /> {f.name}
                <span className="muted" style={{ marginLeft: 'auto' }}>
                  {usersById[f.userId]?.name || ''} · {new Date(f.createdAt).toLocaleDateString()}
                </span>
              </a>
            ))}
        </div>
      )}

      {missed && tab === 'messages' && (
        <div className="missed-bar">
          <span>{missed.n} new messages since you were last here</span>
          <button type="button" className="planner-go" onClick={() => { onAi(true); onMissedDone(); }}><Icon name="spark" size={14} /> Catch me up</button>
          <button type="button" className="tool-btn" title="Dismiss" aria-label="Dismiss" onClick={onMissedDone}><Icon name="close" size={15} /></button>
        </div>
      )}
      <div className="msg-list" ref={listRef} style={tab !== 'messages' ? { display: 'none' } : undefined}>
        {messages.length >= 50 && <button className="load-older" onClick={loadOlder}>Load older messages</button>}
        {messages.length === 0 && (
          <div className="chan-intro">
            <div className="intro-glyph">{isGroup ? null : isDm ? <Avatar user={dmUser} size={64} /> : <span className="intro-hash">#</span>}</div>
            <h2>{isDm ? label : `#${label}`}</h2>
            <p>{isDm
              ? `This is the very beginning of your direct message history with ${label}.`
              : `This is the start of the #${label} channel. ${channel.topic || 'Share announcements and updates here.'}`}</p>
          </div>
        )}
        <MessageList messages={messages} me={me} users={mentionable} usersById={usersById} onOpenThread={onOpenThread} onCreateCard={onCreateCard} flashError={flashError} tools={myTools} />
      </div>
      {showApps && <AppsModal channel={channel} label={label} onClose={() => setShowApps(false)}
        onPlanner={() => { setShowApps(false); setShowPlanner(true); }} onHooks={() => { setShowApps(false); setShowHooks(true); }} />}
      {showHooks && <HooksModal channel={channel} label={label} onClose={() => setShowHooks(false)} />}
      {showPlanner && <PlannerBoardsModal channel={channel} label={label} onClose={() => setShowPlanner(false)} />}

      {tab === 'canvas' ? null : isArchived ? <div className="composer-wrap archived-note">This channel is archived. You can read it, but nobody can post.</div> : <div className="composer-wrap">
        <input
          ref={fileRef}
          type="file"
          style={{ display: 'none' }}
          onChange={e => { const file = e.target.files?.[0]; e.target.value = ''; doUpload(file); }}
        />
        <div className="typing-line">
          {uploading ? 'Uploading to Drive…' : (typingNames.length > 0 && `${typingNames.join(', ')} ${typingNames.length === 1 ? 'is' : 'are'} typing…`)}
        </div>
        <Composer
          placeholder={`Message ${isDm ? label : '#' + label}`}
          users={mentionable}
          onTyping={onTyping}
          onAttach={() => fileRef.current?.click()}
          onStartCall={onHuddle}
          onVoice={doUpload}
          flashError={flashError}
          onSchedule={scheduler(chId, null, say)}
          onSend={async body => {
            const task = !GUEST && /^\/task(?:\s+([\s\S]*))?$/.exec(body);
            if (task) { onCreateCard({ title: (task[1] || '').replace(/\s+/g, ' ').trim() }); return true; }
            const text = body.replace(/^\/planner(?=\s|$)/i, '@Planner');
            try { return !!await sendGuarded(o => api.send(chId, text, undefined, o)); } catch (e) { flashError(e); return false; }
          }}
        />
      </div>}
    </>
  );
}

const scheduler = (channelId, parentId, say) => async (body, at) => {
  const text = body.replace(/^\/planner(?=\s|$)/i, '@Planner');
  if (!await sendGuarded(o => api.schedule(channelId, text, at, parentId || undefined, o))) throw new Error('It wasn’t scheduled.');
  say(`It will be sent ${fmtWhen(at)}. See Later to change that.`);
};

// ---------- messages ----------
function MessageList({ messages, me, users, usersById, onOpenThread, onCreateCard, flashError, tools, inThread = false }) {
  const [menu, setMenu] = useState(null);
  const cardsOn = m => !m.deleted_at && (!usersById[m.user_id]?.is_app || m.planner?.created || m.planner?.reply) ? plannerCardsIn(m.body) : [];
  const lastWith = new Map(messages.flatMap(m => cardsOn(m).map(id => [id, m.id])));
  const [editing, setEditing] = useState(null);
  let lastDay = '', lastUser = null, lastTs = 0;

  return messages.map(m => {
    const day = fmtDay(m.created_at);
    const showDay = day !== lastDay;
    lastDay = day;
    const grouped = !showDay && lastUser === m.user_id && (new Date(m.created_at) - lastTs) < 5 * 60 * 1000;
    lastUser = m.user_id; lastTs = new Date(m.created_at).getTime();
    const u = usersById[m.user_id];
    const mine = Number(m.user_id) === Number(me.id);

    const rx = {};
    for (const r of (m.reactions || [])) {
      rx[r.emoji] = rx[r.emoji] || { count: 0, mine: false };
      rx[r.emoji].count++;
      if (Number(r.user_id) === Number(me.id)) rx[r.emoji].mine = true;
    }

    return (
      <React.Fragment key={m.id}>
        {showDay && <div className="day-divider"><span>{day}</span></div>}
        <div id={`msg-${m.id}`} className={`msg ${grouped ? 'grouped' : ''} ${menu === m.id ? 'menu-open' : ''}`}>
          {!grouped ? <Avatar user={u} /> : <div className="avatar-spacer">{fmtTime(m.created_at)}</div>}
          <div className="msg-body">
            {m.pinned && <div className="msg-pinned"><Icon name="pin" size={12} /> Pinned</div>}
            {!grouped && (
              <div className="msg-meta">
                <span className="msg-author">{u?.name || '?'}</span>
                <StatusMark user={u} />
                {u?.is_app && <span className="msg-app">App</span>}
                <GuestTag user={u} />
                <span className="msg-time">{fmtTime(m.created_at)}</span>
                {m.edited_at && <span className="msg-edited">(edited)</span>}
              </div>
            )}
            {editing === m.id ? (
              <EditBox
                initial={m.body}
                onCancel={() => setEditing(null)}
                onSave={async body => {
                  try {
                    const saved = await sendGuarded(o => api.edit(m.id, body, o));
                    if (saved) setEditing(null);
                    if (saved?.notice) flashError(saved.notice);
                  } catch (e) { flashError(e); }
                }}
              />
            ) : m.huddle && !m.deleted_at ? (
              <HuddleCard message={m} huddles={tools.huddles} me={me} usersById={usersById} kit={{ ...tools.huddleKit, archived: tools.archived }} inThread={inThread} onOpenThread={onOpenThread} />
            ) : (
              <div className="msg-text" dangerouslySetInnerHTML={{ __html: withPictures(renderBody(guestFile(m.channel_id, m.body), users)) }} />
            )}
            {editing !== m.id && fileIn(m.body) && <FileEmbed channelId={m.channel_id} file={fileIn(m.body)} />}
            {!GUEST && editing !== m.id && loopComponentsIn(m.body).map(id => <LoopEmbed key={id} id={id} />)}
            {!GUEST && editing !== m.id && cardsOn(m).filter(id => !inThread || lastWith.get(id) === m.id).map(id => <PlannerCard key={id} id={id} message={m} />)}
            {!GUEST && editing !== m.id && !m.deleted_at && m.app_item && m.app_item.app in APP_CARDS && <AppItemCard key={m.app_item.key} message={m} />}
            <div className="rx-row">
              {Object.entries(rx).map(([emoji, info]) => (
                <button key={emoji} className={`rx ${info.mine ? 'mine' : ''}`} disabled={tools.archived}
                  onClick={() => api.react(m.id, emoji).catch(flashError)}>
                  <Emoji value={emoji} /> <span className="rx-count">{info.count}</span>
                </button>
              ))}
              {Object.keys(rx).length > 0 && !tools.archived && (
                <button className="rx add-rx msg-more" title="Add reaction" onClick={() => setMenu(x => x === m.id ? null : m.id)}><Icon name="emoji" size={15} /></button>
              )}
            </div>
            {!inThread && m.reply_count > 0 && (
              <button className="thread-link" onClick={() => onOpenThread(m)}>
                <span className="thread-dot" /> {m.reply_count} {m.reply_count === 1 ? 'reply' : 'replies'}
                <span className="thread-go">View thread</span>
              </button>
            )}
          </div>
          <div className="msg-actions">
            {!tools.archived && EMOJI.slice(0, 3).map(e => (
              <button key={e} title={`React ${e}`} onClick={() => api.react(m.id, e).catch(flashError)}>{e}</button>
            ))}
            {!inThread && <button title="Reply in thread" onClick={() => onOpenThread(m)}><Icon name="dm" size={16} /></button>}
            {!GUEST && !u?.is_app && !tools.archived && <button title="Create a Planner card" aria-label="Create a Planner card" onClick={() => onCreateCard(cardDraftFrom(m))}><Icon name="planner" size={16} /></button>}
            {mine && !tools.archived && <button title="Edit message" onClick={() => setEditing(m.id)}>✏️</button>}
            {mine && !tools.archived && <button title="Delete message" onClick={() => { if (confirm('Delete this message?')) api.remove(m.id).then(r => { if (r.notice) flashError(r.notice); }, flashError); }}>🗑️</button>}
            <button className="msg-more" title="More" aria-label="More options" aria-haspopup="menu" aria-expanded={menu === m.id} onClick={() => setMenu(x => x === m.id ? null : m.id)}><Icon name="more" size={16} /></button>
          </div>
          {menu === m.id && <MessageMenu message={m} tools={tools} onReact={e => api.react(m.id, e).catch(flashError)} onClose={() => setMenu(null)} />}
        </div>
      </React.Fragment>
    );
  });
}

function cardDraftFrom(m) {
  const text = m.body.replace(/\[([^\]]+)\]\((https?:[^\s)]+)\)/g, '$1 ($2)').replace(/\*\*|~~|`/g, '').trim();
  const first = text.split('\n')[0].trim();
  return { messageId: Number(m.id), title: first.slice(0, 120), description: text === first && first.length <= 120 ? '' : text };
}

function EditBox({ initial, onSave, onCancel }) {
  const [val, setVal] = useState(initial);
  return (
    <div className="editbox">
      <textarea value={val} autoFocus onChange={e => setVal(e.target.value)}
        onKeyDown={e => {
          if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); onSave(val); }
          if (e.key === 'Escape') onCancel();
        }} />
      <div className="edit-actions">
        <button onClick={onCancel}>Cancel</button>
        <button className="primary" onClick={() => onSave(val)}>Save changes</button>
      </div>
    </div>
  );
}

// ---------- thread panel ----------
function ThreadPanel({ thread, channel, label, me, users, mentionable, usersById, onClose, onCreateCard, flashError, tools, say, ai, onReveal }) {
  const all = [thread.root, ...thread.replies];
  const isDm = channel?.kind === 'dm';
  const isArchived = !!channel?.archived_at;
  return (
    <aside className="thread-panel">
      <header className="thread-header">
        <div>
          <div className="thread-title">Thread</div>
          <div className="thread-sub">{isDm ? label : `#${label}`}</div>
        </div>
        <button className="tool-btn" onClick={onClose} title="Close"><Icon name="plus" size={18} className="x-icon" /></button>
      </header>
      <div className="msg-list thread-list">
        {ai.on && thread.replies.length >= 3 && <ThreadSummary ai={ai} rootId={thread.rootId} onReveal={s => {
          const el = [...document.querySelectorAll('.thread-list .msg')].find(x => x.id === `msg-${s.messageId}`);
          if (!el) { onReveal(s); return; }
          el.scrollIntoView({ block: 'center' });
          el.classList.add('found');
          setTimeout(() => el.classList.remove('found'), 2500);
        }} />}
        <MessageList messages={all} me={me} users={mentionable} usersById={usersById} onOpenThread={() => {}} onCreateCard={onCreateCard} flashError={flashError} tools={{ ...tools, archived: isArchived }} inThread />
      </div>
      {!isArchived && <div className="composer-wrap">
        {thread.root.planner && !isDm && <div className="planner-hint">Replies are also added to {thread.root.planner.key || 'the card'} in Planner.</div>}
        <Composer
          placeholder="Reply…"
          users={mentionable}
          onTyping={() => {}}
          flashError={flashError}
          onSchedule={scheduler(thread.channelId, thread.rootId, say)}
          onSend={async body => {
            try {
              const text = body.replace(/^\/planner(?=\s|$)/i, '@Planner');
              const sent = await sendGuarded(o => api.send(thread.channelId, text, thread.rootId, o));
              if (sent?.notice) flashError(sent.notice);
              return !!sent;
            } catch (e) { flashError(e); return false; }
          }}
        />
      </div>}
    </aside>
  );
}

// ---------- composer ----------
function Composer({ placeholder, users, onSend, onTyping, onAttach, onStartCall, onVoice, onSchedule, flashError }) {
  const [timing, setTiming] = useState(false);
  const voice = useRecorder(file => onVoice?.(file), flashError);
  const [val, setVal] = useState('');
  const [mentionQ, setMentionQ] = useState(null);
  const [showEmoji, setShowEmoji] = useState(false);
  const taRef = useRef(null);
  const lastTyping = useRef(0);

  const candidates = mentionQ === null ? [] :
    users.filter(u => u.name.toLowerCase().startsWith(mentionQ.toLowerCase())).slice(0, 6);

  function handleChange(e) {
    const v = e.target.value;
    setVal(v);
    const m = /(^|\s)@([\w-]*)$/.exec(v.slice(0, e.target.selectionStart));
    setMentionQ(m ? m[2] : null);
    const now = Date.now();
    if (now - lastTyping.current > 2000) { lastTyping.current = now; onTyping(); }
  }

  function insertMention(name) {
    const el = taRef.current;
    const pos = el.selectionStart;
    const before = val.slice(0, pos).replace(/@[\w-]*$/, '@' + name + ' ');
    setVal(before + val.slice(pos));
    setMentionQ(null);
    el.focus();
  }

  // wrap the current selection with markdown markers
  function surround(before, after = before) {
    const el = taRef.current;
    const s = el.selectionStart, e = el.selectionEnd;
    const sel = val.slice(s, e) || 'text';
    const next = val.slice(0, s) + before + sel + after + val.slice(e);
    setVal(next);
    requestAnimationFrame(() => {
      el.focus();
      el.selectionStart = s + before.length;
      el.selectionEnd = s + before.length + sel.length;
    });
  }
  function linePrefix(prefix) {
    const el = taRef.current;
    const s = el.selectionStart;
    const lineStart = val.lastIndexOf('\n', s - 1) + 1;
    const next = val.slice(0, lineStart) + prefix + val.slice(lineStart);
    setVal(next);
    requestAnimationFrame(() => { el.focus(); el.selectionStart = el.selectionEnd = s + prefix.length; });
  }
  function insertEmoji(em) {
    const el = taRef.current;
    const s = el.selectionStart;
    setVal(val.slice(0, s) + em + val.slice(s));
    setShowEmoji(false);
    requestAnimationFrame(() => { el.focus(); el.selectionStart = el.selectionEnd = s + em.length; });
  }

  function submit() {
    const body = val.trim();
    if (!body) return;
    setVal('');
    setMentionQ(null);
    // Put the text back when it wasn't sent (refused, or the person cancelled), unless they've
    // started typing something else.
    Promise.resolve(onSend(body)).then(sent => { if (sent === false) setVal(v => v || body); });
  }

  const tools = [
    { name: 'bold', title: 'Bold', fn: () => surround('**') },
    { name: 'italic', title: 'Italic', fn: () => surround('_') },
    { name: 'strike', title: 'Strikethrough', fn: () => surround('~~') },
    { sep: true },
    { name: 'link', title: 'Link', fn: () => surround('[', '](https://)') },
    { sep: true },
    { name: 'listOl', title: 'Ordered list', fn: () => linePrefix('1. ') },
    { name: 'listUl', title: 'Bulleted list', fn: () => linePrefix('- ') },
    { name: 'quote', title: 'Blockquote', fn: () => linePrefix('> ') },
    { sep: true },
    { name: 'code', title: 'Code', fn: () => surround('`') },
    { name: 'codeblock', title: 'Code block', fn: () => surround('```\n', '\n```') },
  ];

  return (
    <div className="composer">
      {candidates.length > 0 && (
        <div className="mention-pop">
          {candidates.map(u => (
            <div key={u.id} className="invite-row" onMouseDown={e => { e.preventDefault(); insertMention(u.name); }}>
              <Avatar user={u} size={20} radius={5} /> @{u.name}
            </div>
          ))}
        </div>
      )}
      {showEmoji && (
        <div className="emoji-pop">
          {['😀', '😂', '😊', '😍', '🤔', '👍', '👏', '🙌', '🔥', '🎉', '❤️', '✅', '👀', '💯', '🚀', '😅', '🙏', '😎', '🥳', '💪'].map(em => (
            <button key={em} onMouseDown={e => { e.preventDefault(); insertEmoji(em); }}>{em}</button>
          ))}
          {pictureNames().map(n => <button key={n} title={`:${n}:`} onMouseDown={e => { e.preventDefault(); insertEmoji(`:${n}:`); }}><Emoji value={`:${n}:`} /></button>)}
        </div>
      )}
      <div className="composer-box">
        <div className="format-bar">
          {tools.map((t, i) => t.sep
            ? <span key={i} className="fmt-sep" />
            : (
              <button key={i} className="fmt-btn" title={t.title} onMouseDown={e => { e.preventDefault(); t.fn(); }}>
                {t.name === 'strike'
                  ? <span className="fmt-strike">S</span>
                  : t.name === 'codeblock'
                    ? <span className="fmt-cb"><Icon name="code" size={16} /></span>
                    : <Icon name={t.name} size={16} />}
              </button>
            ))}
        </div>
        <textarea
          ref={taRef}
          value={val}
          placeholder={placeholder}
          onChange={handleChange}
          onKeyDown={e => {
            if (e.key === 'Enter' && !e.shiftKey && candidates.length === 0) { e.preventDefault(); submit(); }
            if (e.key === 'Tab' && candidates.length > 0) { e.preventDefault(); insertMention(candidates[0].name); }
          }}
        />
        <div className="composer-actions">
          <div className="ca-left">
            {onAttach && <button className="ca-btn" title="Attach a file (saved to Drive)" onClick={onAttach}><Icon name="plus" size={18} /></button>}
            <button className="ca-btn" title="Emoji" onMouseDown={e => { e.preventDefault(); setShowEmoji(s => !s); }}><Icon name="emoji" size={18} /></button>
            <button className="ca-btn" title="Mention someone" onMouseDown={e => { e.preventDefault(); setVal(v => v + '@'); taRef.current?.focus(); }}><Icon name="at" size={18} /></button>
            {onStartCall && <button className="ca-btn call" title="Huddle in this conversation" onClick={onStartCall}><Icon name="video" size={18} /></button>}
            {onVoice && !voice.on && <button className="ca-btn" title="Record a voice clip" aria-label="Record a voice clip" onClick={voice.start}><Icon name="mic" size={18} /></button>}
            {voice.on && <span className="voice-on" role="status"><span className="voice-dot" />{voice.time}
              <button type="button" className="planner-go" onClick={() => voice.stop(true)}>Send clip</button>
              <button type="button" className="planner-go" onClick={() => voice.stop(false)}>Cancel</button></span>}
          </div>
          <div className="ca-right">
          <button className="ca-btn" disabled={!val.trim()} title="Send later" aria-label="Send later" onClick={() => setTiming(true)}><Icon name="clock" size={17} /></button>
          <button className={`ca-send ${val.trim() ? 'ready' : ''}`} onClick={submit} disabled={!val.trim()} title="Send">
            <Icon name="send" size={16} />
          </button>
          </div>
        </div>
      </div>
      {timing && <WhenModal title="Send later" action="Schedule" about={plainText(val).slice(0, 140)} onClose={() => setTiming(false)}
        onPick={async at => { await onSchedule(val.trim(), at); setVal(''); setTiming(false); }} />}
    </div>
  );
}

// ---------- new workspace modal ----------
function NewWorkspaceModal({ onClose, onCreate }) {
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal" onClick={e => e.stopPropagation()}>
        <h3>Create a workspace</h3>
        <p className="modal-sub">A workspace is its own space with separate channels, members, and messages. You'll start with a fresh #general — add people from any channel's “Add people”.</p>
        <label>Workspace name
          <input autoFocus value={name} onChange={e => setName(e.target.value)} placeholder="e.g. Acme Corp" maxLength={60}
            onKeyDown={e => { if (e.key === 'Enter' && name.trim().length >= 2 && !busy) { setBusy(true); onCreate(name.trim()); } }} />
        </label>
        <div className="modal-actions">
          <button onClick={onClose}>Cancel</button>
          <button className="primary" disabled={name.trim().length < 2 || busy}
            onClick={() => { setBusy(true); onCreate(name.trim()); }}>
            {busy ? 'Creating…' : 'Create workspace'}
          </button>
        </div>
      </div>
    </div>
  );
}

// ---------- new channel modal ----------
function NewDmModal({ people, existingDmUserIds, me, onClose, onPick }) {
  const [q, setQ] = useState('');
  const [chosen, setChosen] = useState([]);
  const toggle = id => setChosen(l => l.includes(id) ? l.filter(x => x !== id) : l.length < 8 ? [...l, id] : l);
  const query = q.trim().toLowerCase();
  const list = people
    .filter(u => Number(u.id) !== Number(me.id))
    .filter(u => !query || (u.name || '').toLowerCase().includes(query) || (u.email || '').toLowerCase().includes(query))
    .sort((a, b) => (a.name || '').localeCompare(b.name || ''));
  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal" onClick={e => e.stopPropagation()}>
        <h3>New message</h3>
        <p className="modal-sub">Choose one person, or up to 8 for a group message. To reach someone who isn’t listed, add them to a channel in this workspace first.</p>
        <label>To
          <input autoFocus value={q} onChange={e => setQ(e.target.value)} placeholder="Search people by name or email" />
        </label>
        <div className="dm-picker">
          {list.length === 0 && <div className="dm-picker-empty">No people match “{q}”.</div>}
          {list.map(u => {
            const has = existingDmUserIds.has(Number(u.id));
            const on = chosen.includes(Number(u.id));
            return (
              <button key={u.id} type="button" aria-pressed={on} className={`dm-picker-item ${on ? 'chosen' : ''}`} onClick={() => toggle(Number(u.id))} onDoubleClick={() => onPick(Number(u.id))}>
                <Avatar user={u} size={30} radius={7} />
                <span className="dm-picker-who">
                  <span className="dm-picker-name">{u.name} <GuestTag user={u} /></span>
                  <span className="dm-picker-email">{u.email}</span>
                </span>
              {(on || has) && <span className={`dm-picker-tag ${on ? 'on' : 'open'}`}>{on ? 'Chosen' : 'Open'}</span>}
              </button>
            );
          })}
        </div>
        <div className="modal-actions"><button onClick={onClose}>Cancel</button><button className="primary" disabled={!chosen.length} onClick={() => onPick(chosen.length === 1 ? chosen[0] : chosen)}>{chosen.length > 1 ? 'Start group message' : 'Message'}</button></div>
      </div>
    </div>
  );
}
