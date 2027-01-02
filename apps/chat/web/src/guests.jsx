import React, { useCallback, useEffect, useState } from 'react';
import { api } from './api.js';

const day = ts => new Date(ts).toLocaleDateString([], { month: 'long', day: 'numeric', year: 'numeric' });
const pad = n => String(n).padStart(2, '0');
const dateField = ts => { if (!ts) return ''; const d = new Date(ts); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
const endOf = value => (value ? new Date(`${value}T23:59:59`).toISOString() : null);
const list = names => names.map(n => `#${n}`).join(', ').replace(/, ([^,]*)$/, ' and $1');

export const GuestTag = ({ user }) => (user?.is_guest ? <span className="msg-app guest-tag" title="From outside your organization">Guest</span> : null);

export function GuestDoor({ children }) {
  const [token] = useState(() => new URLSearchParams(location.hash.slice(1)).get('join'));
  const [state, setState] = useState(token ? 'asking' : 'in');
  const [invite, setInvite] = useState(null);
  const [problem, setProblem] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const onEnded = () => setState(s => (s === 'in' ? 'ended' : s));
    const onHash = () => location.reload();
    window.addEventListener('guest-ended', onEnded);
    window.addEventListener('hashchange', onHash);
    return () => { window.removeEventListener('guest-ended', onEnded); window.removeEventListener('hashchange', onHash); };
  }, []);
  useEffect(() => {
    if (token) api.invitation(token).then(setInvite, e => setProblem(e.message));
  }, [token]);

  const enter = () => { history.replaceState(null, '', '/guest'); setState('in'); };
  const join = async () => {
    setBusy(true); setProblem('');
    try { await api.guestJoin(token); enter(); } catch (e) { setInvite(null); setProblem(e.message); setBusy(false); }
  };

  if (state === 'in') return children;
  if (state === 'ended') return (
    <main className="guest-door"><div className="modal">
      <h3>You’re signed out</h3>
      <p className="modal-sub">Your guest access ended or you signed out. Ask the person who invited you for a new link.</p>
    </div></main>
  );
  return (
    <main className="guest-door"><div className="modal">
      {invite ? <>
        <h3>Join {invite.workspace} in SynergyChat</h3>
        <p className="modal-sub">{invite.by || 'Someone'} invited you to {list(invite.channels)} as a guest. You’ll only see {invite.channels.length > 1 ? 'those channels' : 'that channel'}, including older messages and files there.</p>
        <p className="modal-sub">You’ll join as <b>{invite.name}</b> ({invite.email}).{invite.replaces ? ` This replaces ${invite.replaces} in this browser.` : ''}</p>
        <div className="modal-actions"><button type="button" className="primary" disabled={busy} onClick={join}>{busy ? 'Joining…' : 'Join'}</button></div>
      </> : problem ? <>
        <h3>This link doesn’t work</h3>
        <p className="modal-sub" role="alert">{problem}</p>
        <div className="modal-actions"><button type="button" onClick={enter}>I’ve already joined here</button></div>
      </> : <p className="modal-sub">Checking your invitation…</p>}
    </div></main>
  );
}

export function GuestsModal({ channel, label, onClose, onChanged }) {
  const [data, setData] = useState(null);
  const [form, setForm] = useState({ name: '', email: '', ends: '' });
  const [link, setLink] = useState(null);
  const [copied, setCopied] = useState(false);
  const [problem, setProblem] = useState('');
  const [busy, setBusy] = useState(false);
  const load = useCallback(() => api.guests(channel.id).then(setData, e => setProblem(e.message)), [channel.id]);
  useEffect(() => { load(); }, [load]);

  const act = async fn => {
    setBusy(true); setProblem('');
    try { await fn(); await load(); onChanged?.(); } catch (e) { setProblem(e.message); } finally { setBusy(false); }
  };
  const show = ({ guest, link: url }) => { setCopied(false); setLink({ name: guest.name, url }); };
  const invite = e => {
    e.preventDefault();
    act(async () => {
      show(await api.guestInvite(channel.id, { name: form.name, email: form.email, endsAt: endOf(form.ends) }));
      setForm({ name: '', email: '', ends: '' });
    });
  };
  const today = dateField(Date.now());
  const field = key => ({ value: form[key], onChange: e => setForm(f => ({ ...f, [key]: e.target.value })) });

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal planner-modal" role="dialog" aria-modal="true" aria-labelledby="guests-title" onClick={e => e.stopPropagation()} onKeyDown={e => { if (e.key === 'Escape') onClose(); }}>
        <h3 id="guests-title">Guests in #{label}</h3>
        <p className="modal-sub">A guest is someone outside your organization. They see only this channel, including its older messages and files. They can join huddles, read the canvas and draw on the whiteboard.</p>
        {data?.refused && data.canManage && <p className="modal-sub">{data.refused}</p>}
        {data && !data.refused && (
          <form className="hook-form" onSubmit={invite}>
            <label>Name<input autoFocus required maxLength={60} autoComplete="off" {...field('name')} placeholder="Dana Lee" /></label>
            <label>Email<input required type="email" maxLength={200} autoComplete="off" {...field('email')} placeholder="dana@example.com" /></label>
            <label>Access ends (optional)<input type="date" min={today} {...field('ends')} /></label>
            <div className="hook-buttons"><button type="submit" className="planner-go" disabled={busy || !form.name.trim() || !form.email.trim()}>Invite</button></div>
          </form>
        )}
        {link && (
          <div className="guest-link" role="status">
            {link.url ? <>
              <p>Send this link to {link.name} yourself. It works once, within 7 days. Anyone who opens it joins as {link.name}.</p>
              <span className="planner-add">
                <input readOnly aria-label="Invitation link" value={link.url} onFocus={e => e.target.select()} />
                <button type="button" className="planner-go" onClick={() => navigator.clipboard.writeText(link.url).then(() => setCopied(true), () => {})}>{copied ? 'Copied' : 'Copy'}</button>
              </span>
            </> : <p>{link.name} is already signed in as your guest, so they can see this channel now.</p>}
          </div>
        )}
        {problem && <p className="planner-problem" role="alert">{problem}</p>}
        {data?.guests.map(g => (
          <div key={g.id} className="guest-row">
            <span className="guest-who"><b>{g.name}</b><span className="hit-meta">{g.email} · {g.joinedAt ? 'Joined' : 'Hasn’t joined yet'}{!data.canManage && g.endsAt ? ` · Until ${day(g.endsAt)}` : ''}</span></span>
            {data.canManage && <span className="guest-acts">
              <label>Ends <input type="date" min={today} value={dateField(g.endsAt)} disabled={busy} aria-label={`When ${g.name}’s access ends`}
                onChange={e => { const v = e.target.value; if (!v || v >= today) act(() => api.guestChange(channel.id, g.id, { endsAt: endOf(v) })); }} /></label>
              <button type="button" className="planner-go" disabled={busy} onClick={() => act(async () => show(await api.guestLink(channel.id, g.id)))}>New link</button>
              <button type="button" className="planner-go" disabled={busy} onClick={() => { if (confirm(`Remove ${g.name} from #${label}? They lose access right away. Their messages stay.`)) act(() => api.guestRemove(channel.id, g.id)); }}>Remove</button>
            </span>}
          </div>
        ))}
        {data && !data.guests.length && <p className="modal-sub">No guests here yet.</p>}
        <div className="modal-actions"><button type="button" onClick={onClose}>Done</button></div>
      </div>
    </div>
  );
}
