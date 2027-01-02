import React, { useEffect, useRef, useState } from 'react';
import { api } from './api.js';
import { Icon } from './App.jsx';
import { fmtWhen, plainText } from './basics.jsx';

function useAnswer() {
  const [state, setState] = useState(null);
  const turn = useRef(0);
  useEffect(() => () => { turn.current = -1; }, []);
  const run = async (kind, fn) => {
    const mine = ++turn.current;
    setState({ kind, busy: true });
    try {
      const data = await fn();
      if (turn.current === mine) setState({ kind, data });
    } catch (e) {
      if (turn.current === mine) setState({ kind, problem: e.message });
    }
  };
  return [state, run, () => { turn.current++; setState(null); }];
}

function Items({ title, items, onReveal }) {
  if (!items?.length) return null;
  return (
    <section className="ai-part">
      {title && <h4>{title}</h4>}
      <ul>
        {items.map((it, i) => (
          <li key={i}>
            <span>{it.text}</span>
            <span className="ai-sources">
              {it.sources.map(s => (
                <button key={s.messageId} type="button" title={`${s.place}: ${plainText(s.text)}`} onClick={() => onReveal(s)}>
                  {s.author}, {fmtWhen(s.createdAt)}
                </button>
              ))}
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}

const many = (n, one, more) => `${n} ${n === 1 ? one : more}`;
function Result({ state, onReveal }) {
  if (!state) return null;
  const { kind, busy, problem, data } = state;
  if (busy) return <p className="ai-note" role="status">{kind === 'ask' ? 'Looking through your messages…' : 'Reading the messages…'}</p>;
  if (problem) return <p className="planner-problem" role="alert">{problem}</p>;
  const left = data.hidden > 0 && ` ${many(data.hidden, 'message was', 'messages were')} left out by your organization’s rules.`;
  if (kind === 'ask') {
    return (
      <div className="ai-result" role="status">
        {data.found ? <Items items={data.answer} onReveal={onReveal} /> : <p>I couldn’t find that in the messages you can see. Try naming a person, a channel or a word that was used.</p>}
        <p className="ai-note">{data.looked ? `From ${many(data.looked, 'message', 'messages')} in conversations you’re in.` : ''}{left}</p>
      </div>
    );
  }
  const empty = !data.points.length && !data.decisions.length && !data.forYou.length;
  return (
    <div className="ai-result" role="status">
      {empty && <p>{data.count ? 'Nothing important in there.' : 'There are no new messages to sum up.'}</p>}
      <Items title="For you" items={data.forYou} onReveal={onReveal} />
      <Items title="Main points" items={data.points} onReveal={onReveal} />
      <Items title="Decided" items={data.decisions} onReveal={onReveal} />
      {data.count > 0 && <p className="ai-note">
        {data.trimmed ? `From the newest ${many(data.count, 'message', 'messages')}; older ones aren’t included.` : `From ${many(data.count, 'message', 'messages')}${data.since === 'week' ? ' in the last 7 days' : ''}.`}{left}
      </p>}
    </div>
  );
}

const Made = ({ ai }) => <p className="ai-note ai-made">Written by {ai.model} at {ai.service}. It can be wrong, so check the messages it links to. Only you see this.</p>;

export function AiPanel({ ai, request, channel, label, workspaceId, onClose, onReveal }) {
  const [question, setQuestion] = useState('');
  const [asked, setAsked] = useState('');
  const [state, run] = useAnswer();
  const box = useRef(null);
  const ask = q => { const text = q.trim(); if (text.length < 3) return; setAsked(text); run('ask', () => api.aiAsk(text, workspaceId)); };
  const catchUp = () => { setAsked(''); run('catchup', () => api.aiCatchUp(channel.id, request.channelId === Number(channel.id) ? request.after : undefined)); };
  useEffect(() => {
    if (request.question) { setQuestion(request.question); ask(request.question); }
    else if (request.catchUp) catchUp();
    else box.current?.focus();
  }, [request]); // eslint-disable-line
  const name = channel && (channel.kind === 'dm' ? label : `#${label}`);
  return (
    <aside className="thread-panel ai-panel" aria-label="AI help">
      <header className="thread-header">
        <div>
          <div className="thread-title">AI help</div>
          <div className="thread-sub">Reads only conversations you’re in</div>
        </div>
        <button className="tool-btn" onClick={onClose} title="Close" aria-label="Close AI help"><Icon name="close" size={18} /></button>
      </header>
      <div className="ai-body">
        <form className="ai-ask" onSubmit={e => { e.preventDefault(); ask(question); }}>
          <textarea ref={box} rows={2} maxLength={1000} value={question} aria-label="Your question" placeholder="Ask about past messages"
            onChange={e => setQuestion(e.target.value)}
            onKeyDown={e => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); ask(question); } }} />
          <button type="submit" className="planner-go" disabled={state?.busy || question.trim().length < 3}>Ask</button>
        </form>
        {channel && <button type="button" className="planner-go ai-catch" disabled={state?.busy} onClick={catchUp}>Catch me up on {name}</button>}
        {state && <h3 className="ai-head">{state.kind === 'ask' ? asked : 'What you missed'}</h3>}
        <Result state={state} onReveal={onReveal} />
        <Made ai={ai} />
      </div>
    </aside>
  );
}

export function ThreadSummary({ ai, rootId, onReveal }) {
  const [state, run, clear] = useAnswer();
  useEffect(() => { clear(); }, [rootId]); // eslint-disable-line
  if (!state) return <button type="button" className="planner-go ai-sum" onClick={() => run('thread', () => api.aiThread(rootId))}><Icon name="spark" size={14} /> Summarize this thread</button>;
  return (
    <div className="ai-box">
      <button type="button" className="tool-btn" title="Close summary" aria-label="Close summary" onClick={clear}><Icon name="close" size={15} /></button>
      <Result state={state} onReveal={onReveal} />
      {state.data && <Made ai={ai} />}
    </div>
  );
}
