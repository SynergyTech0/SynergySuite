import React, { useEffect, useState } from 'react';
import { api } from './api.js';
import { Avatar } from './App.jsx';

const BLANK = { name: '', about: '', icon: '📄', topic: '', private: false, canvas: '', people: [], board: null, apps: [] };
const clean = v => v.replace(/\s+/g, '-').toLowerCase();

const contents = t => [
  t.canvas && 'Canvas', t.board && 'Planner board', ...t.apps.map(a => a.name),
  t.people.length > 0 && `${t.people.length} ${t.people.length === 1 ? 'person' : 'people'}`,
].filter(Boolean).join(', ');

function PeoplePick({ people, me, chosen, onToggle }) {
  const [q, setQ] = useState('');
  const find = q.trim().toLowerCase();
  const list = people.filter(u => Number(u.id) !== Number(me.id) && !u.is_app && (!find || `${u.name} ${u.email || ''}`.toLowerCase().includes(find)))
    .sort((a, b) => (a.name || '').localeCompare(b.name || ''));
  return (
    <div className="tpl-people">
      <input value={q} onChange={e => setQ(e.target.value)} placeholder="Search people" aria-label="Search people" />
      <div className="dm-picker">
        {list.map(u => (
          <label key={u.id} className="dm-picker-item pick-row"><input type="checkbox" checked={chosen.includes(Number(u.id))} onChange={() => onToggle(Number(u.id))} /><Avatar user={u} size={24} radius={6} /><span className="dm-picker-name">{u.name}</span></label>))}
        {!list.length && <div className="dm-picker-empty">No one matches.</div>}
      </div>
    </div>
  );
}

const flip = (list, id) => list.includes(id) ? list.filter(x => x !== id) : [...list, id];

export function TemplateEditor({ draft, people, me, workspaceId, workspaceName, guarded, onClose, onSaved }) {
  const [t, setT] = useState({ ...BLANK, ...draft });
  const [lists, setLists] = useState((draft?.board?.lists || []).map(l => l.title).join('\n'));
  const [offered, setOffered] = useState([]);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  const set = b => setT(x => ({ ...x, ...b }));
  useEffect(() => { api.templates(workspaceId).then(r => setOffered(r.apps)).catch(() => {}); }, [workspaceId]);

  const plain = offered.filter(a => !t.apps.some(x => x.app === a.id && x.target));
  const targeted = t.apps.filter(a => a.target);
  const toggleApp = id => set({ apps: t.apps.some(a => a.app === id && !a.target) ? t.apps.filter(a => a.app !== id || a.target) : [...t.apps, { app: id }] });

  function board() {
    const was = t.board || { lists: [], cards: [] };
    const next = lists.split('\n').map(s => s.trim()).filter(Boolean)
      .map((title, i) => was.lists.find(l => l.title === title) || (was.lists[i] && !lists.split('\n').includes(was.lists[i].title) ? { ...was.lists[i], title } : { title }));
    if (!next.length) return null;
    const cards = (was.cards || []).map(c => ({ ...c, list: next.findIndex(l => l === was.lists[c.list] || l.title === was.lists[c.list]?.title) })).filter(c => c.list >= 0);
    return { lists: next, cards };
  }

  async function save() {
    setBusy(true); setProblem('');
    try {
      const body = { ...t, workspaceId, board: board() };
      const done = await guarded(o => api.templateSave(t.id, { ...body, dlpOverride: o }));
      if (done) return onSaved(done);
    } catch (e) { setProblem(e.message); }
    setBusy(false);
  }

  async function remove() {
    if (!confirm(`Delete the “${draft.name}” template? Channels made from it stay as they are.`)) return;
    setBusy(true); setProblem('');
    try { await api.templateDelete(t.id); onSaved(null); } catch (e) { setProblem(e.message); setBusy(false); }
  }

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal planner-modal" role="dialog" aria-label="Channel template" onClick={e => e.stopPropagation()}>
        <h3>{t.id ? 'Change template' : 'New template'}</h3>
        <p className="modal-sub">Everyone in {workspaceName || 'this workspace'} can see and use this template.</p>
        {draft?.missed?.length > 0 && <p className="planner-problem" role="alert">Some of the channel couldn’t be copied. {draft.missed.join(' ')}</p>}
        <div className="tpl-name">
          <label>Icon<input value={t.icon} maxLength={16} onChange={e => set({ icon: e.target.value })} /></label>
          <label>Name<input autoFocus value={t.name} maxLength={60} placeholder="Client project" onChange={e => set({ name: e.target.value })} /></label>
        </div>
        <label>What it’s for <span className="opt">(optional)</span><input value={t.about} maxLength={200} onChange={e => set({ about: e.target.value })} /></label>
        <label>Channel description <span className="opt">(optional)</span><input value={t.topic} maxLength={250} onChange={e => set({ topic: e.target.value })} /></label>
        <label className="row"><input type="checkbox" checked={t.private} onChange={e => set({ private: e.target.checked })} /><span><strong>Start as a private channel</strong></span></label>
        <label>Canvas <span className="opt">(Markdown)</span>
          <textarea rows={9} value={t.canvas} maxLength={20000} onChange={e => set({ canvas: e.target.value })} />
          <span className="tpl-hint">{'{{channel}}, {{owner}} and {{date}} are filled in when the channel is made.'}</span>
        </label>
        <label>Planner board lists <span className="opt">(one per line; leave empty for no board)</span>
          <textarea rows={4} value={lists} placeholder={'To do\nDoing\nDone'} onChange={e => setLists(e.target.value)} />
          {t.board?.cards?.length > 0 && <span className="tpl-hint">{t.board.cards.length} starting {t.board.cards.length === 1 ? 'card' : 'cards'} included.</span>}
        </label>
        {(plain.length > 0 || targeted.length > 0) && <fieldset className="tpl-set"><legend>Apps</legend>
          {plain.map(a => <label key={a.id} className="row"><input type="checkbox" checked={t.apps.some(x => x.app === a.id)} onChange={() => toggleApp(a.id)} /><span><strong>{a.name}</strong> <span className="opt">{a.about}</span></span></label>)}
          {targeted.map(a => <label key={`${a.app}:${a.target}`} className="row"><input type="checkbox" checked onChange={() => set({ apps: t.apps.filter(x => x !== a) })} /><span><strong>{a.name}</strong> <span className="opt">{a.targetName}</span></span></label>)}
        </fieldset>}
        <fieldset className="tpl-set"><legend>People to add</legend>
          <PeoplePick people={people} me={me} chosen={t.people} onToggle={id => set({ people: flip(t.people, id) })} />
        </fieldset>
        {problem && <p className="planner-problem" role="alert">{problem}</p>}
        <div className="modal-actions">
          {t.id && <button type="button" className="danger-text" disabled={busy} onClick={remove}>Delete template</button>}
          <button type="button" onClick={onClose}>Cancel</button>
          <button type="button" className="primary" disabled={busy || t.name.trim().length < 2} onClick={save}>{busy ? 'Saving…' : 'Save template'}</button>
        </div>
      </div>
    </div>
  );
}

export function NewChannelModal({ people, me, workspaceId, workspaceName, guarded, onClose, onMade }) {
  const [found, setFound] = useState(null);
  const [pick, setPick] = useState(null);
  const [edit, setEdit] = useState(null);
  const [name, setName] = useState('');
  const [topic, setTopic] = useState('');
  const [isPrivate, setPrivate] = useState(false);
  const [parts, setParts] = useState([]);
  const [joining, setJoining] = useState([]);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  const [made, setMade] = useState(null);
  const load = () => api.templates(workspaceId).then(r => setFound(r.templates)).catch(e => { setFound([]); setProblem(e.message); });
  useEffect(() => { load(); }, [workspaceId]);

  function choose(t) {
    setPick(t);
    setTopic(t?.topic || ''); setPrivate(!!t?.private); setJoining(t?.people || []);
    setParts(['canvas', 'board', 'apps']);
    setProblem('');
  }

  async function create() {
    setBusy(true); setProblem('');
    try {
      const ch = await api.makeChannel({ name, topic, kind: isPrivate ? 'private' : 'public', workspaceId, ...(pick ? { template: pick.id, parts, memberIds: joining } : {}) });
      await onMade(ch);
      if (ch.setup?.problems.length) return setMade(ch);
      onClose();
    } catch (e) { setProblem(e.message); setBusy(false); }
  }

  if (edit) {
    return <TemplateEditor draft={edit} people={people} me={me} workspaceId={workspaceId} workspaceName={workspaceName} guarded={guarded}
      onClose={() => setEdit(null)} onSaved={async t => { setEdit(null); await load(); choose(t); }} />;
  }

  if (made) {
    return (
      <div className="modal-backdrop" onClick={onClose}>
        <div className="modal" role="dialog" aria-label="Channel made" onClick={e => e.stopPropagation()}>
          <h3>#{made.name} is ready</h3>
          <p className="modal-sub">These parts of the template didn’t work. The channel is there, and you can add them yourself.</p>
          <ul className="tpl-problems" role="alert">{made.setup.problems.map((p, i) => <li key={i}><strong>{p.part}:</strong> {p.message}</li>)}</ul>
          <div className="modal-actions"><button type="button" className="primary" autoFocus onClick={onClose}>Open the channel</button></div>
        </div>
      </div>
    );
  }

  const options = pick ? [
    pick.canvas && ['canvas', 'Canvas', 'Filled in and ready to edit'],
    pick.board && ['board', 'Planner board', pick.board.lists.map(l => l.title).join(', ')],
    pick.apps.length > 0 && ['apps', pick.apps.map(a => a.name).join(', '), 'Updates appear in the channel'],
  ].filter(Boolean) : [];

  return (
    <div className="modal-backdrop" onClick={busy ? undefined : onClose}>
      <div className="modal planner-modal" role="dialog" aria-label="Create a channel" onClick={e => e.stopPropagation()}>
        <h3>Create a channel</h3>
        <p className="modal-sub">Start empty, or from a template that sets things up for you.</p>
        <div className="tpl-grid" role="group" aria-label="Start from">
          <button type="button" className="tpl-card" aria-pressed={!pick} onClick={() => choose(null)}><span className="tpl-icon">#</span><span><strong>Empty channel</strong><span className="opt">Just the conversation</span></span></button>
          {(found || []).map(t => (
            <button key={t.id} type="button" className="tpl-card" aria-pressed={pick?.id === t.id} onClick={() => choose(t)}>
              <span className="tpl-icon">{t.icon}</span><span><strong>{t.name}</strong><span className="opt">{t.about || contents(t)}</span></span>
            </button>))}
        </div>
        <div className="tpl-links">
          {!found && <span className="opt">Loading templates…</span>}
          {pick && <button type="button" className="planner-go" onClick={() => setEdit(pick.mine ? pick : { ...pick, id: undefined, name: `${pick.name} copy`.slice(0, 60) })}>{pick.mine ? 'Change this template' : 'Make my own copy'}</button>}
          <button type="button" className="planner-go" onClick={() => setEdit({})}>New template</button>
        </div>
        <label>Name<div className="input-hash"><span>#</span><input autoFocus value={name} onChange={e => setName(clean(e.target.value))} placeholder="e.g. marketing" /></div></label>
        <label>Description <span className="opt">(optional)</span><input value={topic} onChange={e => setTopic(e.target.value)} placeholder="What's this channel about?" /></label>
        <label className="row">
          <input type="checkbox" checked={isPrivate} onChange={e => setPrivate(e.target.checked)} />
          <span><strong>Make private</strong><br /><span className="opt">When a channel is set to private, it can only be viewed or joined by invitation.</span></span>
        </label>
        {options.length > 0 && <fieldset className="tpl-set"><legend>Set up for you</legend>
          {options.map(([id, title, about]) => <label key={id} className="row"><input type="checkbox" checked={parts.includes(id)} onChange={() => setParts(p => flip(p, id))} /><span><strong>{title}</strong><br /><span className="opt">{about}</span></span></label>)}
        </fieldset>}
        {pick && <fieldset className="tpl-set"><legend>Add people{joining.length ? ` (${joining.length})` : ''}</legend>
          <PeoplePick people={people} me={me} chosen={joining} onToggle={id => setJoining(j => flip(j, id))} />
        </fieldset>}
        {problem && <p className="planner-problem" role="alert">{problem}</p>}
        <div className="modal-actions">
          <button type="button" disabled={busy} onClick={onClose}>Cancel</button>
          <button type="button" className="primary" disabled={busy || !name.trim()} onClick={create}>{busy ? pick ? 'Setting up…' : 'Creating…' : 'Create'}</button>
        </div>
      </div>
    </div>
  );
}
