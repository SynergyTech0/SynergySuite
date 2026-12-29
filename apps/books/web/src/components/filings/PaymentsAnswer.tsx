import { useState } from 'react';
import { formatDate, formatMoney } from '../../lib/format';
import { useEfileAction } from '../../hooks/useEfile';
import { Problem, Text, toCents } from './parts';

type Made = { date: string; cents: number; confirmation: string };

export function PaymentsAnswer({ title, year, form, quarter = 0, name, value }: { title: string; year: number; form: string; quarter?: number; name: string; value: unknown }) {
  const save = useEfileAction();
  const made = (value as Made[] | undefined) ?? null;
  const [f, setF] = useState({ date: '', amount: '', confirmation: '' });
  const put = (next: Made[]) => save.mutate({ path: `${year}/answers`, body: { form, quarter, key: name, value: next } }, { onSuccess: () => setF({ date: '', amount: '', confirmation: '' }) });
  const cents = toCents(f.amount);
  return (
    <div className="mt-4">
      <h3 className="text-sm font-medium text-gray-900">{title}</h3>
      {made === null && <p className="text-sm text-amber-700">Not answered. Add each one, or say there were none.</p>}
      {made?.length === 0 && <p className="text-sm text-gray-500">None.</p>}
      {made?.map((d) => (
        <div key={d.confirmation} className="text-sm flex gap-4 py-1">
          <span>{formatDate(d.date)}</span>
          <span className="tabular-nums">{formatMoney(d.cents, { cents: true })}</span>
          <span className="text-gray-500">{d.confirmation}</span>
          <button className="text-primary-700 hover:underline" onClick={() => put(made.filter((x) => x !== d))}>
            Remove
          </button>
        </div>
      ))}
      <div className="flex items-end gap-3 flex-wrap mt-2">
        <Text label="Date paid" type="date" value={f.date} onChange={(date) => setF({ ...f, date })} />
        <Text label="Amount" value={f.amount} onChange={(amount) => setF({ ...f, amount })} />
        <Text label="Confirmation number" value={f.confirmation} onChange={(confirmation) => setF({ ...f, confirmation })} />
        <button className="btn-secondary" disabled={!f.date || !cents || cents < 0 || !f.confirmation.trim()} onClick={() => put([...(made ?? []), { date: f.date, cents: cents as number, confirmation: f.confirmation.trim() }])}>
          Add
        </button>
        {made === null && (
          <button className="btn-secondary" onClick={() => put([])}>
            There were none
          </button>
        )}
      </div>
      <Problem error={save.error} />
    </div>
  );
}

export function AmountAnswer({ label, help, year, form, quarter = 0, name, value, whole }: { label: string; help?: string; year: number; form: string; quarter?: number; name: string; value: unknown; whole?: boolean }) {
  const save = useEfileAction();
  const [text, setText] = useState<string | null>(null);
  const saved = typeof value === 'number' ? (whole ? String(value) : (value / 100).toFixed(2)) : '';
  const shown = text ?? saved;
  const parsed = whole ? (/^\d+$/.test(shown.trim()) ? Number(shown) : null) : toCents(shown);
  return (
    <div className="py-2">
      <div className="flex items-end gap-3">
        <div className="flex-1">
          <Text label={label} value={shown} onChange={setText} placeholder="Not answered" />
        </div>
        <button
          className="btn-secondary"
          aria-label={`Save ${label}`}
          disabled={text === null || parsed === null || save.isPending}
          onClick={() => save.mutate({ path: `${year}/answers`, body: { form, quarter, key: name, value: parsed } }, { onSuccess: () => setText(null) })}
        >
          Save
        </button>
      </div>
      {help && <p className="text-xs text-gray-500 mt-1">{help}</p>}
      <Problem error={save.error} />
    </div>
  );
}
