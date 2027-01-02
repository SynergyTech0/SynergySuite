import React, { useCallback, useEffect, useReducer, useRef, useState } from 'react';
import { GUEST } from './api.js';
import { callRequest, closed, framePermissions, inAppReducer, interruptsCall, openRequest, placeOf } from './inapp.js';

const narrow = () => window.matchMedia('(max-width: 900px)').matches;

async function signedOut() {
  try {
    if (GUEST) return (await fetch('/guest/api/me', { cache: 'no-store' })).status === 401;
    const res = await fetch('/', { method: 'HEAD', redirect: 'manual', cache: 'no-store' });
    return res.type === 'opaqueredirect' || res.status === 401;
  } catch { return false; }
}

export function useInApp(activeId, onThread, divert) {
  const [state, dispatch] = useReducer(inAppReducer, closed);
  const [expired, setExpired] = useState(false);
  const frames = useRef(new Map());
  const stateRef = useRef(state);
  stateRef.current = state;
  const threadRef = useRef(onThread);
  threadRef.current = onThread;
  const divertRef = useRef(divert);
  divertRef.current = divert;

  const check = useCallback(() => { signedOut().then(setExpired); }, []);

  const openPlace = useCallback(place => {
    if (interruptsCall(stateRef.current, place) && !confirm('Leave the huddle you’re in?')) return;
    dispatch({ type: 'open', place });
    check();
  }, [check]);

  const open = useCallback((url, name) => {
    const place = placeOf(url, name);
    if (place) openPlace(place);
    else window.open(url, '_blank', 'noopener');
  }, [openPlace]);

  const onClickCapture = useCallback(e => {
    if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    const a = e.target.closest?.('a[href]');
    if (!a || a.dataset.newTab !== undefined || a.hasAttribute('download')) return;
    const place = placeOf(a.href, a.dataset.name ?? a.textContent ?? '');
    if (!place) return;
    e.preventDefault();
    if (!divertRef.current?.(place)) openPlace(place);
  }, [openPlace]);

  useEffect(() => {
    const onMessage = e => {
      const call = callRequest(e, stateRef.current.apps, frames.current);
      if (call?.type === 'synergy:left') dispatch({ type: 'close', key: call.app.key });
      if (call?.type === 'synergy:thread') {
        dispatch(narrow() ? { type: 'hide' } : { type: 'full', on: false });
        threadRef.current?.(call.app.url);
      }
      if (call) return;
      const place = openRequest(e, stateRef.current.apps, frames.current);
      if (place && !divertRef.current?.(place)) openPlace(place);
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, [openPlace]);

  useEffect(() => {
    dispatch(narrow() ? { type: 'hide' } : { type: 'full', on: false });
  }, [activeId]);

  useEffect(() => {
    if (!state.apps.some(a => a.call)) return;
    const warn = e => { e.preventDefault(); e.returnValue = ''; };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [state.apps]);

  return { state, dispatch, open, onClickCapture, frames, check, expired };
}

const closeLabel = app => (app.call ? 'Leave huddle' : `Close ${app.title}`);

export function InAppBar({ inApp, Icon }) {
  const { state, dispatch } = inApp;
  const app = state.shown ? null : state.apps.find(a => a.call) || state.apps[state.apps.length - 1];
  if (!app) return null;
  return (
    <div className="inapp-bar" role="status">
      <Icon name={app.icon} size={16} />
      <span className="inapp-bar-text">{app.call ? 'You’re in a huddle' : `${app.title} is still open`}</span>
      <button type="button" onClick={() => dispatch({ type: 'show', key: app.key })}>Return</button>
      <button type="button" onClick={() => dispatch({ type: 'close', key: app.key })}>{app.call ? 'Leave' : 'Close'}</button>
    </div>
  );
}

export function InAppPanel({ inApp, Icon }) {
  const { state, dispatch, frames, check, expired } = inApp;
  const app = state.apps.find(a => a.key === state.shown);
  const back = useRef(null);
  const tabs = useRef(null);
  const wasShown = useRef(false);
  useEffect(() => {
    if (app && !wasShown.current) back.current?.focus();
    wasShown.current = !!app;
  }, [app]);
  useEffect(() => { tabs.current?.querySelector('.active')?.scrollIntoView({ block: 'nearest', inline: 'nearest' }); }, [state.shown, state.apps]);
  if (!state.apps.length) return null;
  return (
    <section className={`inapp ${app ? '' : 'away'}`} aria-label="Open apps" aria-hidden={!app}>
      <header className="inapp-head">
        <button ref={back} type="button" className="tool-btn" title="Back to the conversation" aria-label="Back to the conversation" onClick={() => dispatch({ type: 'hide' })}><Icon name="back" /></button>
        <div ref={tabs} className="inapp-tabs" role="tablist" aria-label="Open apps">
          {state.apps.map(a => (
            <span key={a.key} className={`inapp-tab ${a.key === state.shown ? 'active' : ''}`}>
              <button type="button" role="tab" aria-selected={a.key === state.shown} onClick={() => dispatch({ type: 'show', key: a.key })}>
                <Icon name={a.icon} size={15} /><span className="inapp-title">{a.title}</span>
              </button>
              <button type="button" className="inapp-x" title={closeLabel(a)} aria-label={closeLabel(a)} onClick={() => dispatch({ type: 'close', key: a.key })}><Icon name="close" size={14} /></button>
            </span>
          ))}
        </div>
        <button type="button" className="tool-btn inapp-full" aria-pressed={state.full} title={state.full ? 'Show the conversation beside it' : 'Full width'} aria-label={state.full ? 'Show the conversation beside it' : 'Full width'}
          onClick={() => dispatch({ type: 'full', on: !state.full })}><Icon name={state.full ? 'shrink' : 'grow'} /></button>
        {app && <a className="tool-btn" data-new-tab="" href={app.url} target="_blank" rel="noopener noreferrer" title="Open in new tab" aria-label="Open in new tab"><Icon name="out" /></a>}
      </header>
      <div className="inapp-frames">
        {state.apps.map(a => (
          <iframe key={a.key} ref={el => { if (el) frames.current.set(a.key, el); else frames.current.delete(a.key); }}
            className={a.key === state.shown ? '' : 'away'} title={a.title} src={a.url} allow={framePermissions(a.app)} allowFullScreen onLoad={check} />
        ))}
        {expired && (
          <div className="inapp-expired" role="alert">
            <h2>Your sign-in ended</h2>
            <p>Sign in again to keep working here.</p>
            <button type="button" className="primary" onClick={() => location.reload()}>Sign in</button>
          </div>
        )}
      </div>
    </section>
  );
}
