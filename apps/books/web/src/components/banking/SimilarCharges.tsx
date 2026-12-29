import { useState } from 'react';
import { Check, ChevronDown, ChevronRight, Layers, Loader2 } from 'lucide-react';
import { Card } from '../ui';
import { formatMoney, formatDate } from '../../lib/format';
import type { BankGroup, BankGroups } from '../../hooks/useBankFeed';

const ASIDE: Record<string, string> = {
  personal: 'Looks personal',
  health: 'May mention health care',
  returned: 'Returned payment',
  ledger: 'May already be in the ledger, so match it below',
  'payout-recorded': 'Customer payments are already recorded',
};

const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`;

function Group({ group, busy, blocked, onAdd }: { group: BankGroup; busy: boolean; blocked: boolean; onAdd: (ids: string[]) => void }) {
  const [open, setOpen] = useState(false);
  const [changed, setChanged] = useState<Record<string, boolean>>({});
  const rows = [...group.lines.map((l) => ({ ...l, why: '' })), ...group.aside];
  const isTicked = (l: { id: string; why: string }) => (l.why === 'ledger' ? false : changed[l.id] ?? !l.why);
  const chosen = rows.filter(isTicked);
  const total = chosen.reduce((sum, l) => sum + Math.round(l.amount * 100), 0) / 100;
  const Chevron = open ? ChevronDown : ChevronRight;
  return (
    <li className="border-b border-gray-100 last:border-0">
      <div className="px-4 py-3 flex items-center gap-3 flex-wrap">
        <button
          className="flex items-center gap-2 text-left min-w-0 flex-1"
          aria-expanded={open}
          aria-label={`${open ? 'Hide' : 'Show'} the lines for ${group.name}`}
          onClick={() => setOpen(!open)}
        >
          <Chevron className="w-4 h-4 text-gray-400 shrink-0" />
          <span className="min-w-0">
            <span className="block text-sm font-medium text-gray-900 truncate">{group.name}</span>
            <span className="block text-xs text-gray-500">
              You picked {group.account.number} {group.account.name} {plural(group.picks, 'time')}
              {group.aside.length > 0 && ` · ${group.aside.length} left for you to check`}
            </span>
          </span>
        </button>
        <span className={`text-sm tabular-nums ${group.direction === 'CREDIT' ? 'text-green-700' : 'text-gray-900'}`}>
          {plural(chosen.length, 'line')}, {formatMoney(total)}
        </span>
        <button className="btn-primary text-xs py-1.5 px-3" disabled={blocked || chosen.length === 0} onClick={() => onAdd(chosen.map((l) => l.id))}>
          {busy ? <Loader2 className="w-3.5 h-3.5 mr-1 animate-spin" /> : <Check className="w-3.5 h-3.5 mr-1" />}
          Add {chosen.length}
        </button>
      </div>
      {open && (
        <ul className="pb-3 pl-10 pr-4">
          {rows.map((l) => (
            <li key={l.id}>
              <label className="flex items-start gap-3 py-1.5 text-sm">
                <input
                  type="checkbox"
                  className="mt-1"
                  aria-label={`Include ${l.description} on ${formatDate(l.date)}`}
                  checked={isTicked(l)}
                  disabled={l.why === 'ledger'}
                  onChange={(e) => setChanged((c) => ({ ...c, [l.id]: e.target.checked }))}
                />
                <span className="w-24 shrink-0 text-gray-500">{formatDate(l.date)}</span>
                <span className="flex-1 min-w-0 break-words text-gray-900">
                  {l.description}
                  {l.why && <span className="block text-xs text-amber-700">{ASIDE[l.why] ?? 'Check this one'}</span>}
                </span>
                <span className="tabular-nums text-gray-900">{formatMoney(l.amount)}</span>
              </label>
            </li>
          ))}
        </ul>
      )}
    </li>
  );
}

export function SimilarCharges({
  data,
  adding,
  onAdd,
  onAfter,
}: {
  data: BankGroups;
  adding: string | null;
  onAdd: (group: BankGroup, ids: string[]) => void;
  onAfter: (after: number) => void;
}) {
  return (
    <Card className="mb-6">
      <div className="px-4 py-3 flex items-center gap-3 flex-wrap border-b border-gray-100">
        <Layers className="w-4 h-4 text-primary-600" />
        <h2 className="text-sm font-semibold text-gray-900 flex-1">Similar charges</h2>
        <label className="text-xs text-gray-500">
          Group them after{' '}
          <select
            aria-label="Picks before similar charges are grouped"
            className="px-1.5 py-1 text-xs rounded-md border border-gray-300 bg-white"
            value={data.after}
            onChange={(e) => onAfter(Number(e.target.value))}
          >
            {[...new Set([2, 3, 4, 5, 8, 10, data.after])]
              .sort((a, b) => a - b)
              .map((n) => (
                <option key={n} value={n}>
                  {n}
                </option>
              ))}
          </select>{' '}
          picks of the same type
        </label>
      </div>
      {data.groups.length + data.mixed.length === 0 ? (
        <p className="px-4 py-4 text-sm text-gray-500">
          None yet. Once you give one vendor the same type {data.after} times, the rest of its lines show up here to add together.
        </p>
      ) : (
        <ul>
          {data.groups.map((g) => (
            <Group key={g.key} group={g} busy={adding === g.key} blocked={!!adding} onAdd={(ids) => onAdd(g, ids)} />
          ))}
          {data.mixed.map((m) => (
            <li key={m.key} className="px-4 py-3 border-b border-gray-100 last:border-0">
              <p className="text-sm font-medium text-gray-900">{m.name}</p>
              <p className="text-xs text-amber-700">
                Your picks differ ({m.choices.map((c) => `${c.count} ${c.account ? c.account.name : 'left out'}`).join(', ')}), so pick{' '}
                {m.count === 1 ? 'this line' : `each of these ${m.count} lines`} below
              </p>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}
