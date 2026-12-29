import { formatDate, formatMoney } from '../../lib/format';

export const money = (cents: number): string => formatMoney(cents, { cents: true });
export const dollars = (cents?: number | null): string => (cents ? (cents / 100).toFixed(2) : '');
export const period = (r: { periodStart: string; periodEnd: string }): string => `${formatDate(r.periodStart)} to ${formatDate(r.periodEnd)}`;

export function Check({ label, checked, onChange }: { label: string; checked: boolean; onChange: (v: boolean) => void }) {
  return (
    <label className="flex items-center gap-2 text-sm text-gray-700">
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} />
      {label}
    </label>
  );
}

export function Group({ title, note, children }: { title: string; note?: string; children: React.ReactNode }) {
  return (
    <fieldset className="border-t border-gray-100 pt-4">
      <legend className="text-sm font-semibold text-gray-900 pr-2">{title}</legend>
      {note && <p className="text-xs text-gray-500 mb-3">{note}</p>}
      <div className="grid sm:grid-cols-2 gap-3">{children}</div>
    </fieldset>
  );
}
