import { useState } from 'react';
import { Plus, Trash2 } from 'lucide-react';
import { FormModal } from '../ui';
import { AccountSelect } from '../forms/AccountSelect';
import { formatMoney } from '../../lib/format';
import { homeParts, sharePercent, toCents } from '../../lib/homeOffice';
import type { HomeOffice, SplitPart } from '../../lib/homeOffice';
import { useAccounts } from '../../hooks/useAccounts';

type Row = { accountId: string; amount: string; note: string };
const blank = (): Row => ({ accountId: '', amount: '', note: '' });
const toRow = (p: SplitPart): Row => ({ accountId: p.accountId, amount: (p.cents / 100).toFixed(2), note: p.note ?? '' });

export function SplitSummary({ parts }: { parts: SplitPart[] }) {
  const accounts = useAccounts().data ?? [];
  return (
    <ul className="text-sm text-gray-900 min-w-[13rem]">
      {parts.map((p) => {
        const account = accounts.find((a) => a.id === p.accountId);
        return (
          <li key={p.accountId} className="flex justify-between gap-3">
            <span>{account ? `${account.accountNumber} ${account.name}` : 'Closed account'}</span>
            <span className="tabular-nums">{formatMoney(p.cents / 100)}</span>
          </li>
        );
      })}
    </ul>
  );
}

export function SplitLine({
  description,
  cents,
  accountId,
  parts,
  office,
  isHomeBill,
  saving,
  error,
  onSave,
  onClose,
}: {
  description: string;
  cents: number;
  accountId: string;
  parts: SplitPart[] | null;
  office: HomeOffice | null;
  isHomeBill: boolean;
  saving: boolean;
  error: unknown;
  onSave: (parts: SplitPart[], everyBill: boolean) => void;
  onClose: () => void;
}) {
  const [rows, setRows] = useState<Row[]>(parts?.map(toRow) ?? [{ ...blank(), accountId }, blank()]);
  const [everyBill, setEveryBill] = useState(false);
  const change = (i: number, patch: Partial<Row>) => setRows((all) => all.map((r, k) => (k === i ? { ...r, ...patch } : r)));
  const left = cents - rows.reduce((sum, r) => sum + toCents(r.amount), 0);
  const twice = new Set(rows.map((r) => r.accountId).filter(Boolean)).size < rows.filter((r) => r.accountId).length;
  const complete = rows.length >= 2 && rows.every((r) => r.accountId && toCents(r.amount) > 0) && left === 0 && !twice;
  const share = office && rows[0]?.accountId ? homeParts(cents, rows[0].accountId, office) : null;
  const atShare = !!share && share.length === rows.length && share.every((p, i) => rows[i].accountId === p.accountId && toCents(rows[i].amount) === p.cents);

  return (
    <FormModal
      title="Split this line"
      submitLabel="Use this split"
      onClose={onClose}
      onSubmit={() =>
        onSave(
          rows.map((r) => ({ accountId: r.accountId, cents: toCents(r.amount), ...(r.note.trim() && { note: r.note.trim() }) })),
          everyBill && atShare && !isHomeBill,
        )
      }
      disabled={!complete}
      pending={saving}
      error={error}
      wide
    >
      <p className="text-sm text-gray-700">
        <span className="font-medium text-gray-900">{description}</span>, {formatMoney(cents / 100)}
      </p>
      <div className="space-y-2">
        {rows.map((r, i) => (
          <div key={i} className="flex flex-wrap sm:flex-nowrap items-center gap-2">
            <AccountSelect label={`Account for part ${i + 1}`} value={r.accountId} onChange={(id) => change(i, { accountId: id })} className="input basis-full sm:basis-0 sm:flex-1 min-w-0" />
            <input
              type="number"
              step="0.01"
              min="0.01"
              className="input w-28 text-right"
              aria-label={`Amount for part ${i + 1}`}
              value={r.amount}
              onChange={(e) => change(i, { amount: e.target.value })}
            />
            <input
              className="input flex-1 min-w-0"
              placeholder="Note, if you want one"
              maxLength={200}
              aria-label={`Note for part ${i + 1}`}
              value={r.note}
              onChange={(e) => change(i, { note: e.target.value })}
            />
            <button
              type="button"
              className="p-1 text-gray-400 hover:text-red-600 disabled:invisible"
              aria-label={`Remove part ${i + 1}`}
              disabled={rows.length <= 2}
              onClick={() => setRows((all) => all.filter((_, k) => k !== i))}
            >
              <Trash2 className="w-4 h-4" />
            </button>
          </div>
        ))}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" className="btn-secondary text-xs py-1.5 px-3" disabled={rows.length >= 20} onClick={() => setRows((all) => [...all, blank()])}>
          <Plus className="w-3.5 h-3.5 mr-1" />
          Add a part
        </button>
        {office && (
          <button type="button" className="btn-secondary text-xs py-1.5 px-3" disabled={!share || share.length < 2} onClick={() => share && setRows(share.map(toRow))}>
            Use my home share, {sharePercent(office)}
          </button>
        )}
        <span role="status" className={`text-sm ml-auto ${left === 0 && !twice ? 'text-green-700' : 'text-amber-700'}`}>
          {twice ? 'Use each account once' : left === 0 ? 'Adds up' : left > 0 ? `${formatMoney(left / 100)} left to place` : `${formatMoney(-left / 100)} too much`}
        </span>
      </div>
      {atShare && !isHomeBill && (
        <label className="flex items-center gap-2 text-sm text-gray-700">
          <input type="checkbox" checked={everyBill} onChange={(e) => setEveryBill(e.target.checked)} />
          Suggest this for every bill from this company
        </label>
      )}
    </FormModal>
  );
}
