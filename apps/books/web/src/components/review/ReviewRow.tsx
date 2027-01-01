import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Check, Copy } from 'lucide-react';
import { useAccounts } from '../../hooks/useAccounts';
import type { Accepted, ReviewItem } from '../../hooks/useYearEnd';
import { formatMoney } from '../../lib/format';
import { AccountSelect } from '../forms/AccountSelect';
import { BALANCE, DEDUCTIONS, INCOME, SPECIAL } from '../filings/labels';
import { toCents } from '../filings/parts';
import { TaxRule } from '../tax/TaxRule';

const money = (cents: number) => formatMoney(cents, { cents: true });
const LINES = new Map([...INCOME, ...DEDUCTIONS, ...SPECIAL, ...BALANCE]);
const TYPES: Record<string, string> = { ASSET: 'Something the company owns', LIABILITY: 'Something the company owes', EQUITY: 'The owners’ share', REVENUE: 'Income', EXPENSE: 'Cost' };

export const lineText = (code: string) => {
  const label = LINES.get(code) ?? code;
  return /^L?\d{1,2}[a-c]?$/.test(code) ? `Line ${code.replace(/^L/, 'L-')}, ${label}` : label;
};

function CopyText({ label, text }: { label: string; text: string }) {
  const [done, setDone] = useState(false);
  return (
    <button
      type="button"
      className="inline-flex items-center text-xs text-primary-700 hover:underline"
      onClick={() => navigator.clipboard.writeText(text).then(() => setDone(true))}
    >
      {done ? <Check className="w-3 h-3 mr-1" /> : <Copy className="w-3 h-3 mr-1" />}
      {done ? 'Copied' : label}
    </button>
  );
}

export function ReviewRow({ item, busy, problem, onAccept }: { item: ReviewItem; busy: boolean; problem?: string; onAccept: (a: Accepted) => void }) {
  const [value, setValue] = useState('');
  const [other, setOther] = useState(false);
  const [picks, setPicks] = useState<Record<string, string>>({});
  const [personal, setPersonal] = useState<string[]>([]);
  const accounts = useAccounts().data;
  const { ask, suggestion } = item;
  const label = item.kind === 'account-line' ? suggestion && lineText(suggestion.label) : suggestion?.label;
  const choosing = !!ask || item.kind === 'account-line';
  const open = choosing && (other || !suggestion) && ask?.type !== 'parts';
  const send = (v: unknown) => onAccept({ id: item.id, value: v });
  const amount = ask?.type === 'money' ? toCents(value) : ask?.type === 'percent' && /^\d+(\.\d+)?$/.test(value.trim()) && Number(value) <= 100 ? Number(value) / 100 : null;
  const waiting = ask?.type === 'parts' ? ask.parts.filter((p) => !p.accountId && p.label === 'Pick an account').length : 0;
  const isPicked = ask?.type === 'parts' && Object.values(picks).filter(Boolean).length >= waiting;

  return (
    <li className="py-3 border-b border-gray-100 last:border-0">
      <div className="flex items-start justify-between gap-4">
        <div className="min-w-0">
          <p className="text-sm font-medium text-gray-900 break-words">{item.title}</p>
          {item.detail && <p className="text-sm text-gray-500">{item.kind === 'account-line' ? TYPES[item.detail] ?? item.detail : item.detail}</p>}
        </div>
        {item.cents !== undefined && <span className="text-sm tabular-nums text-gray-900 shrink-0">{money(item.cents)}</span>}
      </div>

      {item.lines && item.lines.length > 1 && (
        <details className="mt-1 text-sm text-gray-600">
          <summary className="cursor-pointer text-primary-700">Show the {item.lines.length} payments</summary>
          {ask?.type === 'text' && <p className="mt-1">Untick any that were personal. Those become your draw.</p>}
          <ul className="mt-1 max-h-64 overflow-y-auto">
            {item.lines.map((l, i) => (
              <li key={i} className="flex justify-between gap-4 py-0.5">
                <span>
                  {ask?.type === 'text' && l.id && (
                    <input
                      type="checkbox"
                      className="mr-2"
                      aria-label={`${l.label} was for business`}
                      checked={!personal.includes(l.id)}
                      onChange={() => setPersonal((p) => (p.includes(l.id!) ? p.filter((id) => id !== l.id) : [...p, l.id!]))}
                    />
                  )}
                  {l.label}
                  {l.note && <span className="ml-2 text-amber-700">{l.note}</span>}
                </span>
                <span className="tabular-nums">{money(l.cents)}</span>
              </li>
            ))}
          </ul>
        </details>
      )}

      {ask?.type === 'parts' && (
        <table className="mt-2 w-full text-sm">
          <tbody>
            {ask.parts.map((p, i) => (
              <tr key={i} className="align-top border-t border-gray-100 first:border-0">
                <td className="py-1.5 pr-3 text-gray-600">{p.items.join(', ')}</td>
                <td className="py-1.5 pr-3 w-56">
                  {p.accountId || p.label !== 'Pick an account' ? (
                    <span className="text-gray-900">{p.label}</span>
                  ) : (
                    <AccountSelect label={`Account for ${p.items[0]}`} className="input text-sm py-1" value={picks[i] ?? ''} onChange={(id) => setPicks({ ...picks, [i]: id })} filter={(a) => a.accountType === 'EXPENSE' || a.accountType === 'EQUITY' || a.accountType === 'ASSET'} />
                  )}
                  <span className={`block text-xs ${/^(Written|Half|Up)/.test(p.counts) ? 'text-green-700' : 'text-amber-700'}`}>{p.counts}</span>
                </td>
                <td className="py-1.5 text-right tabular-nums w-24">{money(p.cents)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}

      <div className="mt-2 flex items-center gap-3 flex-wrap">
        {suggestion && !other && (
          <>
            <button type="button" className="btn-primary text-xs py-1.5 px-3" disabled={busy} aria-label={`Accept ${label} for ${item.title}`} onClick={() => onAccept({ id: item.id, seal: item.seal })}>
              <Check className="w-3.5 h-3.5 mr-1" />
              {label}
            </button>
            <span className={`text-xs ${suggestion.sure === 'high' ? 'text-green-700' : 'text-amber-700'}`}>
              {suggestion.sure === 'high' ? 'Sure' : 'Check this'}
              {suggestion.why && `: ${suggestion.why.charAt(0).toLowerCase()}${suggestion.why.slice(1)}`}
            </span>
          </>
        )}
        {open && ask?.type === 'choice' && (
          <div className="flex gap-2 flex-wrap">
            {ask.options.map((o) => (
              <button key={o.value} type="button" className="btn-secondary text-xs py-1.5 px-3" disabled={busy} onClick={() => send(o.value)}>
                {o.label}
              </button>
            ))}
          </div>
        )}
        {open && ask?.type === 'account' && (
          <AccountSelect label={`Account for ${item.title}`} className="input text-sm py-1 w-64" value={value} onChange={(id) => { setValue(id); if (id) send({ accountId: id }); }} />
        )}
        {open && item.kind === 'account-line' && (
          <select className="input text-sm py-1 w-72" aria-label={`Return line for ${item.title}`} value={value} disabled={busy} onChange={(e) => { setValue(e.target.value); if (e.target.value) send(e.target.value); }}>
            <option value="">Pick a line…</option>
            {(item.detail === 'REVENUE' || item.detail === 'EXPENSE' ? [...INCOME, ...DEDUCTIONS, ...SPECIAL] : BALANCE).map(([code]) => (
              <option key={code} value={code}>
                {lineText(code)}
              </option>
            ))}
          </select>
        )}
        {open && (ask?.type === 'money' || ask?.type === 'percent') && (
          <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); if (amount !== null) send(amount); }}>
            <input className="input text-sm py-1 w-36" aria-label={item.title} inputMode="decimal" placeholder={ask.type === 'money' ? '$0.00' : 'Percent'} value={value} onChange={(e) => setValue(e.target.value)} />
            <button className="btn-secondary text-xs py-1.5 px-3" disabled={busy || amount === null}>Save</button>
          </form>
        )}
        {ask?.type === 'text' && (
          <form className="flex gap-2 flex-1 min-w-[16rem]" onSubmit={(e) => { e.preventDefault(); send({ text: value, ...(personal.length && { personal }) }); }}>
            <input className="input text-sm py-1 flex-1" aria-label={`${ask.label} for ${item.title}`} placeholder={ask.label} maxLength={500} value={value} onChange={(e) => setValue(e.target.value)} />
            <button className="btn-secondary text-xs py-1.5 px-3" disabled={busy || value.trim().length < 5}>Save</button>
            <button type="button" className="text-xs text-gray-600 hover:underline" disabled={busy} onClick={() => send({ drop: true })}>
              Don’t write it off
            </button>
          </form>
        )}
        {ask?.type === 'parts' && !suggestion && (
          <button type="button" className="btn-primary text-xs py-1.5 px-3" disabled={busy || !isPicked || !accounts} onClick={() => send({ picks })}>
            Split it this way
          </button>
        )}
        {ask?.type === 'parts' && (
          <button type="button" className="text-xs text-gray-600 hover:underline" disabled={busy} onClick={() => send({ keep: true })}>
            Leave it as it is
          </button>
        )}
        {suggestion && choosing && ask?.type !== 'parts' && (
          <button type="button" className="text-xs text-gray-600 hover:underline" onClick={() => setOther(!other)}>
            {other ? 'Back' : 'Something else'}
          </button>
        )}
        {item.link && (
          <Link className="text-xs text-primary-700 hover:underline" to={item.link.to}>
            {item.link.label}
          </Link>
        )}
        {item.copy && <CopyText {...item.copy} />}
        {item.ruleKeys && <TaxRule ruleKeys={item.ruleKeys} subject={item.title} receipt={undefined} />}
      </div>
      {problem && <p className="mt-1 text-sm text-red-600">{problem}</p>}
    </li>
  );
}
