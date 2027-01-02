import React, { useEffect, useState } from 'react';
import { api } from './api.js';
import { fmtWhen } from './basics.jsx';
import { RING_MS, huddleIn, lasted, namesOf } from './huddles.js';

function Faces({ ids, usersById, Avatar }) {
  const people = ids.map(id => usersById[id]).filter(Boolean);
  if (!people.length) return null;
  return (
    <span className="huddle-faces" aria-hidden="true">
      {people.slice(0, 4).map(u => <Avatar key={u.id} user={u} size={24} radius={12} />)}
      {people.length > 4 && <span className="huddle-more">+{people.length - 4}</span>}
    </span>
  );
}

export function HuddleCard({ message, huddles, me, usersById, kit, inThread, onOpenThread }) {
  const { Avatar, Icon, join, invite, archived } = kit;
  const live = huddles.find(h => h.id === Number(message.huddle.id));
  const { startedAt, endedAt } = message.huddle;
  const everyone = (message.huddle.everyone || []).map(Number);
  const here = live ? live.here : everyone;
  const inIt = live && here.includes(Number(me.id));
  const title = live ? 'Huddle happening now' : endedAt ? 'Huddle ended' : 'Huddle';
  const text = live
    ? (here.length ? `${namesOf(here, usersById, me)} ${here.length === 1 && !inIt ? 'is' : 'are'} here` : 'Waiting for someone to join')
    : endedAt ? (everyone.length ? `${namesOf(everyone, usersById, me)} · ${lasted(startedAt, endedAt)}` : 'Nobody joined') : '';
  return (
    <div className={`huddle-card ${live ? 'live' : ''}`}>
      <div className="huddle-card-top">
        <span className="huddle-ic"><Icon name="headphones" size={18} /></span>
        <div className="huddle-what"><strong>{title}</strong>{text && <span>{text}</span>}</div>
        <Faces ids={here} usersById={usersById} Avatar={Avatar} />
      </div>
      {(live || (!inThread && message.reply_count > 0)) && (
        <div className="planner-card-actions">
          {live && !archived && <button type="button" className="huddle-join" onClick={() => join(live.channelId)}>{inIt ? 'Return' : 'Join'}</button>}
          {live && !archived && <button type="button" onClick={() => invite(live)}>Invite people</button>}
          {!inThread && <button type="button" onClick={() => onOpenThread(message)}>{message.reply_count ? 'Open thread' : 'Start a thread'}</button>}
        </div>
      )}
    </div>
  );
}

export function RingCard({ ring, place, label, caller, kit, onJoin, onClose }) {
  const { Avatar, Icon } = kit;
  useEffect(() => {
    const t = setTimeout(onClose, RING_MS);
    return () => clearTimeout(t);
  }, [ring.huddle.id, ring.at]); // eslint-disable-line
  useEffect(() => {
    let sound;
    try { sound = new AudioContext(); } catch { return; }
    const tone = (hz, at) => {
      const osc = sound.createOscillator(), gain = sound.createGain();
      osc.frequency.value = hz;
      gain.gain.setValueAtTime(0, sound.currentTime + at);
      gain.gain.linearRampToValueAtTime(0.12, sound.currentTime + at + 0.03);
      gain.gain.linearRampToValueAtTime(0, sound.currentTime + at + 0.35);
      osc.connect(gain).connect(sound.destination);
      osc.start(sound.currentTime + at);
      osc.stop(sound.currentTime + at + 0.4);
    };
    const chime = () => { if (sound.state === 'running') { tone(587, 0); tone(784, 0.22); } };
    chime();
    const t = setInterval(chime, 2500);
    return () => { clearInterval(t); sound.close().catch(() => {}); };
  }, [ring.huddle.id, ring.at]);
  return (
    <div className="ring-card" role="alertdialog" aria-label={`${ring.from.name} is inviting you to a huddle`}>
      <div className="huddle-card-top">
        {caller ? <Avatar user={caller} size={40} radius={10} /> : <span className="huddle-ic"><Icon name="headphones" size={18} /></span>}
        <div className="huddle-what"><strong>{ring.from.name}</strong><span>{place?.kind === 'dm' ? 'is calling you to a huddle' : `invites you to the huddle in #${label}`}</span></div>
      </div>
      <div className="ring-actions">
        <button type="button" onClick={onClose}>Not now</button>
        <button type="button" className="primary" onClick={onJoin}>Join</button>
      </div>
    </div>
  );
}

export function InviteModal({ huddle, channel, label, me, usersById, kit, onClose, say }) {
  const { Avatar } = kit;
  const [picked, setPicked] = useState([]);
  const [problem, setProblem] = useState('');
  const [busy, setBusy] = useState(false);
  const people = (channel?.member_ids || []).map(Number).filter(id => id !== Number(me.id) && !huddle.here.includes(id)).map(id => usersById[id]).filter(u => u && !u.is_app);
  const flip = id => setPicked(p => (p.includes(id) ? p.filter(x => x !== id) : [...p, id]));
  const go = async () => {
    setBusy(true); setProblem('');
    try { const { rang } = await api.huddleInvite(huddle.id, picked); say(`Invited ${rang} ${rang === 1 ? 'person' : 'people'}`); onClose(); }
    catch (e) { setProblem(e.message); setBusy(false); }
  };
  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal planner-modal" role="dialog" aria-label="Invite people to the huddle" onClick={e => e.stopPropagation()}>
        <h3>Invite people to the huddle</h3>
        <p className="modal-sub">Only people in {channel?.kind === 'dm' ? 'this conversation' : `#${label}`} can join. It rings for them unless they’ve paused notifications.</p>
        <div className="huddle-pick">
          {people.map(u => (
            <label key={u.id} className="pick-row"><input type="checkbox" checked={picked.includes(Number(u.id))} onChange={() => flip(Number(u.id))} /><Avatar user={u} size={24} radius={6} /> {u.name}</label>
          ))}
          {!people.length && <p className="modal-sub">Everyone here is already in it.</p>}
        </div>
        {problem && <p className="planner-problem" role="alert">{problem}</p>}
        <div className="modal-actions">
          <button type="button" onClick={onClose}>Cancel</button>
          <button type="button" className="primary" disabled={busy || !picked.length} onClick={go}>Invite</button>
        </div>
      </div>
    </div>
  );
}

export function HuddlesModal({ huddles, workspaceId, places, labelOf, me, usersById, kit, onClose, onReveal, onMeet }) {
  const { Avatar, Icon, join } = kit;
  const [recent, setRecent] = useState(null);
  const [problem, setProblem] = useState('');
  const [where, setWhere] = useState('');
  useEffect(() => { api.huddles(workspaceId).then(d => setRecent(d.recent), e => { setRecent([]); setProblem(e.message); }); }, [workspaceId, huddles]);
  const name = id => { const c = places.get(id); return !c ? 'Another conversation' : c.kind === 'dm' ? labelOf(c) || 'Direct message' : `#${c.name}`; };
  const startable = [...places.values()].filter(c => Number(c.workspace_id) === Number(workspaceId) && !huddleIn(huddles, c.id));
  const enter = id => { onClose(); join(id); };
  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal planner-modal" role="dialog" aria-label="Huddles" onClick={e => e.stopPropagation()}>
        <h3>Huddles</h3>
        <p className="modal-sub">Talk, turn on video or share a screen with the people in a conversation.</p>
        {huddles.length > 0 && <h4 className="huddle-head">Happening now</h4>}
        {huddles.map(h => (
          <div key={h.id} className="later-row">
            <span className="huddle-ic live"><Icon name="headphones" size={16} /></span>
            <span className="later-open"><span>{name(h.channelId)}</span><span className="hit-meta">{h.here.length ? namesOf(h.here, usersById, me) : 'Waiting for someone to join'}</span></span>
            <Faces ids={h.here} usersById={usersById} Avatar={Avatar} />
            <button type="button" className="planner-go" onClick={() => enter(h.channelId)}>{h.here.includes(Number(me.id)) ? 'Return' : 'Join'}</button>
          </div>
        ))}
        <h4 className="huddle-head">Start one</h4>
        <div className="huddle-start">
          <select aria-label="Where to start a huddle" value={where} onChange={e => setWhere(e.target.value)}>
            <option value="">Choose a conversation</option>
            {startable.map(c => <option key={c.id} value={c.id}>{name(Number(c.id))}</option>)}
          </select>
          <button type="button" className="planner-go" disabled={!where} onClick={() => enter(Number(where))}>Start</button>
        </div>
        <h4 className="huddle-head">Recent</h4>
        {recent === null && <p className="modal-sub">Loading…</p>}
        {recent?.map(h => (
          <div key={h.id} className="later-row">
            <button type="button" className="later-open" disabled={!h.messageId} onClick={() => { onClose(); onReveal({ channelId: h.channelId, messageId: h.messageId }); }}>
              <span className="later-text">{name(h.channelId)}</span>
              <span className="hit-meta">{fmtWhen(h.startedAt)} · {lasted(h.startedAt, h.endedAt)} · {namesOf(h.everyone, usersById, me)}</span>
            </button>
          </div>
        ))}
        {recent?.length === 0 && !problem && <p className="modal-sub">Huddles you could join show here after they end.</p>}
        {problem && <p className="planner-problem" role="alert">{problem}</p>}
        <div className="modal-actions">
          {onMeet && <button type="button" onClick={onMeet}>Open SynergyMeet</button>}
          <button type="button" onClick={onClose}>Close</button>
        </div>
      </div>
    </div>
  );
}
