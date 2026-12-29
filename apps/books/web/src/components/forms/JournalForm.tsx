import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Plus, Trash2 } from 'lucide-react';
import { FormModal, Field } from '../ui';
import { useAccounts } from '../../hooks/useAccounts';
import { apiFetch } from '../../lib/api';
import { useAuth } from '../../stores/authStore';
import { formatMoney } from '../../lib/format';

type Line = { accountId: string; debit: string; credit: string; description: string };
const blankLine = (): Line => ({ accountId: '', debit: '', credit: '', description: '' });
const cents = (v: string) => Math.round((parseFloat(v) || 0) * 100);

export function JournalForm({ onClose }: { onClose: () => void }) {
  const orgId = useAuth((s) => s.user?.organizationId);
  const qc = useQueryClient();
  const accounts = useAccounts();
  const [date, setDate] = useState(new Date().toISOString().slice(0, 10));
  const [description, setDescription] = useState('');
  const [reference, setReference] = useState('');
  const [post, setPost] = useState(true);
  const [lines, setLines] = useState<Line[]>([blankLine(), blankLine()]);

  const debit = lines.reduce((s, l) => s + cents(l.debit), 0);
  const credit = lines.reduce((s, l) => s + cents(l.credit), 0);
  const used = lines.filter((l) => l.accountId && (cents(l.debit) || cents(l.credit)));
  const balanced = debit === credit && debit > 0 && used.length >= 2;

  const save = useMutation({
    mutationFn: async () => {
      const j = await apiFetch<{ id: string }>(`/organizations/${orgId}/journals`, {
        method: 'POST',
        body: JSON.stringify({
          date,
          type: 'GENERAL',
          source: 'MANUAL',
          description: description.trim() || undefined,
          reference: reference.trim() || undefined,
          lines: used.map((l) => ({
            accountId: l.accountId,
            debit: cents(l.debit) / 100 || undefined,
            credit: cents(l.credit) / 100 || undefined,
            description: l.description.trim() || undefined,
          })),
        }),
      });
      if (post) await apiFetch(`/organizations/${orgId}/journals/${j.id}/post`, { method: 'POST', body: '{}' });
      return j;
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['journals', orgId] });
      onClose();
    },
  });

  const setLine = (i: number, patch: Partial<Line>) => setLines((ls) => ls.map((l, k) => (k === i ? { ...l, ...patch } : l)));

  return (
    <FormModal
      title="New journal entry"
      onClose={onClose}
      onSubmit={() => save.mutate()}
      submitLabel={post ? 'Save and post' : 'Save as draft'}
      pending={save.isPending}
      error={save.error}
      disabled={!balanced}
      wide
    >
      <div className="grid grid-cols-3 gap-3">
        <Field label="Date">
          <input type="date" className="input" value={date} onChange={(e) => setDate(e.target.value)} required />
        </Field>
        <Field label="Reference">
          <input className="input" value={reference} onChange={(e) => setReference(e.target.value)} />
        </Field>
        <Field label="Memo">
          <input className="input" value={description} onChange={(e) => setDescription(e.target.value)} />
        </Field>
      </div>
      <table className="table">
        <thead>
          <tr>
            <th>Account</th>
            <th className="w-28 text-right">Debit</th>
            <th className="w-28 text-right">Credit</th>
            <th>Description</th>
            <th className="w-8"></th>
          </tr>
        </thead>
        <tbody>
          {lines.map((l, i) => (
            <tr key={i}>
              <td>
                <select className="input" value={l.accountId} onChange={(e) => setLine(i, { accountId: e.target.value })} aria-label="Account">
                  <option value="">Choose an account</option>
                  {(accounts.data ?? [])
                    .filter((a) => a.isActive !== false)
                    .map((a) => (
                      <option key={a.id} value={a.id}>
                        {a.accountNumber} {a.name}
                      </option>
                    ))}
                </select>
              </td>
              <td>
                <input
                  type="number"
                  step="0.01"
                  min="0"
                  className="input text-right"
                  value={l.debit}
                  onChange={(e) => setLine(i, { debit: e.target.value, credit: e.target.value ? '' : l.credit })}
                  aria-label="Debit"
                />
              </td>
              <td>
                <input
                  type="number"
                  step="0.01"
                  min="0"
                  className="input text-right"
                  value={l.credit}
                  onChange={(e) => setLine(i, { credit: e.target.value, debit: e.target.value ? '' : l.debit })}
                  aria-label="Credit"
                />
              </td>
              <td>
                <input className="input" value={l.description} onChange={(e) => setLine(i, { description: e.target.value })} aria-label="Line description" />
              </td>
              <td>
                {lines.length > 2 && (
                  <button type="button" className="p-1 text-gray-400 hover:text-red-600" aria-label="Remove line" onClick={() => setLines((ls) => ls.filter((_, k) => k !== i))}>
                    <Trash2 className="w-4 h-4" />
                  </button>
                )}
              </td>
            </tr>
          ))}
          <tr className="font-medium">
            <td>
              <button type="button" className="btn-secondary text-xs py-1 px-2" onClick={() => setLines((ls) => [...ls, blankLine()])}>
                <Plus className="w-3 h-3 mr-1" />
                Add line
              </button>
            </td>
            <td className="text-right tabular-nums">{formatMoney(debit / 100)}</td>
            <td className="text-right tabular-nums">{formatMoney(credit / 100)}</td>
            <td colSpan={2} className={debit === credit ? 'text-green-600' : 'text-red-600'}>
              {debit === credit ? 'Balanced' : `Off by ${formatMoney(Math.abs(debit - credit) / 100)}`}
            </td>
          </tr>
        </tbody>
      </table>
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" checked={post} onChange={(e) => setPost(e.target.checked)} />
        Post to the ledger now
      </label>
    </FormModal>
  );
}
