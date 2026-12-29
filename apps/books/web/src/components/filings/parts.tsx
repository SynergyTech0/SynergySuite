import { useState, type ReactNode } from 'react';
import { AlertTriangle, Check, Loader2 } from 'lucide-react';
import { formatDate, formatMoney } from '../../lib/format';
import type { Address, Figure } from '../../hooks/useEfile';
import { Field } from '../ui';

export function Loading() {
  return (
    <div className="px-4 py-12 text-center text-sm text-gray-400">
      <Loader2 className="w-5 h-5 animate-spin inline mr-2" />
      Loading…
    </div>
  );
}

export function Problem({ error }: { error: unknown }) {
  if (!error) return null;
  return <div className="my-3 text-sm text-red-600 bg-red-50 border border-red-100 rounded-lg px-4 py-2">{(error as Error).message.replace(/\b(address|value)\./g, '')}</div>;
}

export function Gaps({ gaps, done }: { gaps: string[]; done?: string }) {
  if (!gaps.length) {
    return done ? (
      <p className="text-sm text-green-700 flex items-center gap-2">
        <Check className="w-4 h-4" /> {done}
      </p>
    ) : null;
  }
  return (
    <ul className="space-y-1">
      {gaps.map((g) => (
        <li key={g} className="text-sm text-amber-800 flex gap-2">
          <AlertTriangle className="w-4 h-4 mt-0.5 shrink-0" /> {g}
        </li>
      ))}
    </ul>
  );
}

export function Section({ title, note, actions, children }: { title: string; note?: string; actions?: ReactNode; children: ReactNode }) {
  return (
    <section className="bg-white border border-gray-200 rounded-xl p-5 mb-5">
      <div className="flex items-start justify-between gap-4 mb-3">
        <div>
          <h2 className="font-semibold text-gray-900">{title}</h2>
          {note && <p className="text-sm text-gray-500">{note}</p>}
        </div>
        {actions}
      </div>
      {children}
    </section>
  );
}

export function FigureRow({ label, code, figure, count }: { label: string; code?: string; figure?: Figure; count?: boolean }) {
  const [open, setOpen] = useState(false);
  if (!figure) return null;
  const value = figure.cents === null ? null : count ? String(figure.cents) : formatMoney(figure.cents, { cents: true });
  const canOpen = figure.sources.length > 0;
  return (
    <div className="border-b border-gray-100 last:border-0 py-1.5 text-sm">
      <div className="flex justify-between gap-4">
        <span className="text-gray-700">
          {code && <span className="inline-block w-12 text-gray-400">{code}</span>}
          {label}
        </span>
        {value === null ? (
          <span className="text-amber-700 text-right">Missing: {figure.missing[0]}</span>
        ) : canOpen ? (
          <button type="button" className="tabular-nums text-primary-700 hover:underline" aria-expanded={open} aria-label={`${label} ${value}, show entries`} onClick={() => setOpen(!open)}>
            {value}
          </button>
        ) : (
          <span className="tabular-nums text-gray-900">{value}</span>
        )}
      </div>
      {open && (
        <ul className="mt-1 ml-12 text-xs text-gray-500 space-y-0.5">
          {figure.sources.map((s) => (
            <li key={`${s.kind}-${s.id}`} className="flex justify-between gap-4">
              <span>{s.label || s.id}</span>
              <span className="tabular-nums">{formatMoney(s.cents, { cents: true })}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

export function Pick({ label, value, options, onChange }: { label: string; value: string; options: [string, string][]; onChange: (v: string) => void }) {
  return (
    <Field label={label}>
      <select className="input" aria-label={label} value={value} onChange={(e) => onChange(e.target.value)}>
        {options.map(([v, text]) => (
          <option key={v} value={v}>
            {text}
          </option>
        ))}
      </select>
    </Field>
  );
}

export function Text({ label, value, onChange, ...rest }: { label: string; value: string; onChange: (v: string) => void } & Omit<React.InputHTMLAttributes<HTMLInputElement>, 'value' | 'onChange'>) {
  return (
    <Field label={label}>
      <input className="input" aria-label={label} value={value} onChange={(e) => onChange(e.target.value)} {...rest} />
    </Field>
  );
}

export const blankAddress: Address = { line1: '', line2: '', city: '', state: '', zip: '' };

export const tidyAddress = (a: Address): Address => ({ line1: a.line1.trim(), ...(a.line2?.trim() ? { line2: a.line2.trim() } : {}), city: a.city.trim(), state: a.state.trim().toUpperCase(), zip: a.zip.trim() });

export function AddressFields({ value, onChange }: { value: Address; onChange: (a: Address) => void }) {
  const set = (k: keyof Address) => (v: string) => onChange({ ...value, [k]: v });
  return (
    <>
      <Text label="Street address" value={value.line1} onChange={set('line1')} />
      <Text label="Suite or unit" value={value.line2 ?? ''} onChange={set('line2')} />
      <div className="grid grid-cols-3 gap-3">
        <Text label="City" value={value.city} onChange={set('city')} />
        <Text label="State" value={value.state} onChange={set('state')} maxLength={2} />
        <Text label="ZIP" value={value.zip} onChange={set('zip')} />
      </div>
    </>
  );
}

export const due = (day?: string) => (day ? `Due ${formatDate(day)}` : undefined);

export function toCents(text: string): number | null {
  const t = text.replace(/[$,\s]/g, '');
  const m = /^(-?)(\d+)(?:\.(\d{1,2}))?$/.exec(t);
  if (!m) return null;
  const cents = Number(m[2]) * 100 + Number((m[3] ?? '').padEnd(2, '0'));
  return m[1] ? -cents : cents;
}
