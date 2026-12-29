import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { FormModal, Field } from '../ui';
import { useAccounts, type Account } from '../../hooks/useAccounts';
import { apiFetch } from '../../lib/api';
import { useAuth } from '../../stores/authStore';

const TYPES: Record<string, { label: string; balance: 'DEBIT' | 'CREDIT'; subs: [string, string][] }> = {
  ASSET: {
    label: 'Asset',
    balance: 'DEBIT',
    subs: [
      ['CURRENT_ASSET', 'Current asset'],
      ['FIXED_ASSET', 'Fixed asset'],
      ['OTHER_ASSET', 'Other asset'],
    ],
  },
  LIABILITY: {
    label: 'Liability',
    balance: 'CREDIT',
    subs: [
      ['CURRENT_LIABILITY', 'Current liability'],
      ['LONG_TERM_LIABILITY', 'Long-term liability'],
    ],
  },
  EQUITY: {
    label: 'Equity',
    balance: 'CREDIT',
    subs: [
      ['EQUITY', 'Equity'],
      ['RETAINED_EARNINGS', 'Retained earnings'],
    ],
  },
  REVENUE: {
    label: 'Income',
    balance: 'CREDIT',
    subs: [
      ['OPERATING_REVENUE', 'Operating income'],
      ['OTHER_INCOME', 'Other income'],
    ],
  },
  EXPENSE: {
    label: 'Expense',
    balance: 'DEBIT',
    subs: [
      ['OPERATING_EXPENSE', 'Operating expense'],
      ['COST_OF_GOODS_SOLD', 'Cost of goods sold'],
      ['OTHER_EXPENSE', 'Other expense'],
    ],
  },
};

export function AccountForm({ account, onClose }: { account?: Account; onClose: () => void }) {
  const orgId = useAuth((s) => s.user?.organizationId);
  const qc = useQueryClient();
  const editing = !!account;
  const startType = account?.accountType && TYPES[account.accountType] ? account.accountType : 'EXPENSE';
  const [f, setF] = useState({
    code: account?.accountNumber ?? '',
    name: account?.name ?? '',
    type: startType,
    subType: account?.accountSubtype && TYPES[startType].subs.some(([k]) => k === account.accountSubtype) ? account.accountSubtype : TYPES[startType].subs[0][0],
    parentId: account?.parentId ?? '',
    description: account?.description ?? '',
  });
  const accounts = useAccounts();
  const t = TYPES[f.type];
  const parents = (accounts.data ?? []).filter((a) => a.accountType === f.type && a.id !== account?.id);

  const save = useMutation({
    mutationFn: () =>
      editing
        ? apiFetch(`/organizations/${orgId}/accounts/${account!.id}`, {
            method: 'PUT',
            body: JSON.stringify({
              name: f.name.trim(),
              subType: f.subType,
              parentId: f.parentId || undefined,
              description: f.description.trim() || undefined,
            }),
          })
        : apiFetch(`/organizations/${orgId}/accounts`, {
            method: 'POST',
            body: JSON.stringify({
              code: f.code.trim(),
              name: f.name.trim(),
              type: f.type,
              subType: f.subType,
              normalBalance: t.balance,
              parentId: f.parentId || undefined,
              description: f.description.trim() || undefined,
            }),
          }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['accounts', orgId] });
      onClose();
    },
  });

  return (
    <FormModal
      title={editing ? `Edit ${account!.accountNumber} ${account!.name}` : 'New account'}
      onClose={onClose}
      onSubmit={() => save.mutate()}
      submitLabel={editing ? 'Save changes' : 'Add account'}
      pending={save.isPending}
      error={save.error}
      disabled={!f.code.trim() || !f.name.trim()}
    >
      <div className="grid grid-cols-3 gap-3">
        <Field label="Number">
          <input className="input" value={f.code} onChange={(e) => setF({ ...f, code: e.target.value })} pattern="[A-Za-z0-9-]+" required autoFocus={!editing} disabled={editing} />
        </Field>
        <div className="col-span-2">
          <Field label="Name">
            <input className="input" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} required />
          </Field>
        </div>
      </div>
      <div className="grid grid-cols-2 gap-3">
        <Field label="Type">
          <select
            className="input"
            disabled={editing}
            value={f.type}
            onChange={(e) => setF({ ...f, type: e.target.value, subType: TYPES[e.target.value].subs[0][0], parentId: '' })}
          >
            {Object.entries(TYPES).map(([k, v]) => (
              <option key={k} value={k}>
                {v.label}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Detail type">
          <select className="input" value={f.subType} onChange={(e) => setF({ ...f, subType: e.target.value })}>
            {t.subs.map(([k, label]) => (
              <option key={k} value={k}>
                {label}
              </option>
            ))}
          </select>
        </Field>
      </div>
      <Field label="Sub-account of">
        <select className="input" value={f.parentId} onChange={(e) => setF({ ...f, parentId: e.target.value })}>
          <option value="">None</option>
          {parents.map((a) => (
            <option key={a.id} value={a.id}>
              {a.accountNumber} {a.name}
            </option>
          ))}
        </select>
      </Field>
      <Field label="Description">
        <input className="input" value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} />
      </Field>
    </FormModal>
  );
}
