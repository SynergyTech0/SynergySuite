import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Check, Download, FileText, Loader2, Pencil, Plus, RotateCcw, Trash2, X } from 'lucide-react';
import { Card, Field, FormModal, PageHeader, StatusPill, TabBar } from '../components/ui';
import type { PillVariant } from '../components/ui';
import { AccountSelect } from '../components/forms/AccountSelect';
import { ExpenseForm } from '../components/forms/ExpenseForm';
import { TaxRule } from '../components/tax/TaxRule';
import { isMoneyAccount } from '../hooks/useAccounts';
import { useExpenseActions, useExpenses, type Expense } from '../hooks/useExpenses';
import { num } from '../hooks/useOrgList';
import { expensesCsv, expenseState, type ExpenseState } from '../lib/expenses';
import { formatDate, formatMoney, today } from '../lib/format';
import { useAuth } from '../stores/authStore';

const STATES: Record<ExpenseState, { label: string; variant: PillVariant }> = {
  waiting: { label: 'Waiting for approval', variant: 'warning' },
  owed: { label: 'Approved, owed back', variant: 'info' },
  done: { label: 'In the ledger', variant: 'success' },
  rejected: { label: 'Rejected', variant: 'danger' },
};
const TABS: [string, string][] = [
  ['all', 'All'],
  ['waiting', 'Waiting'],
  ['owed', 'To pay back'],
  ['done', 'In the ledger'],
  ['rejected', 'Rejected'],
];

export function Expenses() {
  const query = useExpenses();
  const actions = useExpenseActions();
  const me = useAuth((s) => s.user);
  const [params, setParams] = useSearchParams();
  const [form, setForm] = useState<{ expense?: Expense } | null>(null);
  const [tab, setTab] = useState('all');
  const [picked, setPicked] = useState<string[]>([]);
  const [paying, setPaying] = useState(false);
  const [rejecting, setRejecting] = useState<Expense | null>(null);
  const [removing, setRemoving] = useState<Expense | null>(null);

  useEffect(() => {
    if (params.get('new')) {
      setForm({});
      setParams({}, { replace: true });
    }
  }, [params, setParams]);

  const all = query.data?.items ?? [];
  const canApprove = query.data?.canApprove ?? false;
  const inState = (state: ExpenseState) => all.filter((e) => expenseState(e) === state);
  const sum = (list: Expense[]) => list.reduce((s, e) => s + Math.round(num(e.amount) * 100), 0) / 100;
  const rows = tab === 'all' ? all : inState(tab as ExpenseState);
  const owed = inState('owed');
  const chosen = owed.filter((e) => picked.includes(e.id));
  const busy = actions.decide.isPending || actions.remove.isPending;
  const failure = actions.decide.error || actions.remove.error;

  const download = () => {
    const url = URL.createObjectURL(new Blob([expensesCsv(rows)], { type: 'text/csv' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = `expenses-${today()}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div>
      <PageHeader
        title="Expenses"
        subtitle="Submit receipts, approve them into the ledger, and pay people back"
        actions={
          <>
            <button className="btn-secondary" onClick={download} disabled={rows.length === 0}>
              <Download className="w-4 h-4 mr-2" />
              CSV
            </button>
            <button className="btn-primary" onClick={() => setForm({})}>
              <Plus className="w-4 h-4 mr-2" />
              New expense
            </button>
          </>
        }
      />

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 mb-6">
        {(
          [
            ['Waiting for approval', inState('waiting')],
            ['Owed back to people', owed],
            ['In the ledger', [...inState('done'), ...owed]],
          ] as [string, Expense[]][]
        ).map(([label, list]) => (
          <div key={label} className="stat-card">
            <p className="stat-value text-lg">{formatMoney(sum(list))}</p>
            <p className="text-xs text-gray-500">
              {label} ({list.length})
            </p>
          </div>
        ))}
      </div>

      {failure && <p className="text-sm text-red-600 mb-4">{(failure as Error).message}</p>}

      <Card>
        <div className="px-4 pt-2 flex items-center justify-between gap-4 flex-wrap">
          <TabBar
            tabs={TABS.map(([key, label]) => ({ key, label, count: key === 'all' ? all.length : inState(key as ExpenseState).length }))}
            active={tab}
            onChange={setTab}
          />
          {canApprove && chosen.length > 0 && (
            <button className="btn-primary text-sm" onClick={() => setPaying(true)}>
              Pay back {formatMoney(sum(chosen))}
            </button>
          )}
        </div>
        <div className="overflow-x-auto">
          <table className="min-w-full">
            <thead>
              <tr className="border-b border-gray-200 text-xs font-semibold uppercase tracking-wider text-gray-500 bg-gray-50">
                {canApprove && <th className="px-4 py-2.5 w-8" />}
                <th className="px-4 py-2.5 text-left">Date</th>
                <th className="px-4 py-2.5 text-left">Expense</th>
                <th className="px-4 py-2.5 text-left">Account</th>
                <th className="px-4 py-2.5 text-left">Submitted by</th>
                <th className="px-4 py-2.5 text-right">Amount</th>
                <th className="px-4 py-2.5 text-left">Status</th>
                <th className="px-4 py-2.5 text-right">Action</th>
              </tr>
            </thead>
            <tbody>
              {(query.isLoading || query.isError || rows.length === 0) && (
                <tr>
                  <td colSpan={8} className="px-4 py-10 text-center text-sm text-gray-500">
                    {query.isLoading ? (
                      <Loader2 className="w-5 h-5 animate-spin inline" />
                    ) : query.isError ? (
                      <span className="text-red-600">{(query.error as Error).message || 'Expenses could not be loaded.'}</span>
                    ) : tab === 'all' ? (
                      'No expenses yet. Add one with New expense.'
                    ) : (
                      'Nothing here.'
                    )}
                  </td>
                </tr>
              )}
              {rows.map((e) => {
                const state = expenseState(e);
                const open = state === 'waiting' || state === 'rejected';
                const mine = e.createdBy === me?.id;
                return (
                  <tr key={e.id} className="border-b border-gray-100 last:border-0 hover:bg-gray-50">
                    {canApprove && (
                      <td className="px-4 py-2.5">
                        {state === 'owed' && (
                          <input
                            type="checkbox"
                            aria-label={`Pay back ${e.expenseNumber}`}
                            checked={picked.includes(e.id)}
                            onChange={() => setPicked((p) => (p.includes(e.id) ? p.filter((id) => id !== e.id) : [...p, e.id]))}
                          />
                        )}
                      </td>
                    )}
                    <td className="px-4 py-2.5 text-sm text-gray-500 whitespace-nowrap">{formatDate(e.expenseDate)}</td>
                    <td className="px-4 py-2.5 text-sm">
                      <p className="font-medium text-gray-900">{e.merchant || e.description}</p>
                      <p className="text-xs text-gray-500">
                        {e.expenseNumber}
                        {e.notes && ` · ${e.notes}`}
                      </p>
                      {e.decisionNote && <p className="text-xs text-red-600">{e.decisionNote}</p>}
                    </td>
                    <td className="px-4 py-2.5 text-sm text-gray-600">
                      <p>{e.account?.name ?? '-'}</p>
                      <TaxRule accountIds={[e.accountId]} subject={e.merchant || e.description || e.expenseNumber} receipt={!!e.receipt} />
                    </td>
                    <td className="px-4 py-2.5 text-sm text-gray-600">{e.submittedBy ?? '-'}</td>
                    <td className="px-4 py-2.5 text-sm text-right tabular-nums">{formatMoney(num(e.amount))}</td>
                    <td className="px-4 py-2.5">
                      <StatusPill
                        status={e.status}
                        variant={STATES[state].variant}
                        label={e.reimbursedAt ? 'Paid back' : STATES[state].label}
                      />
                    </td>
                    <td className="px-4 py-2.5 text-right whitespace-nowrap">
                      <div className="inline-flex gap-1 items-center">
                        {e.receipt && (
                          <a
                            className="p-1.5 rounded-lg text-gray-500 hover:bg-gray-100"
                            href={actions.receiptUrl(e.id)}
                            target="_blank"
                            rel="noreferrer"
                            aria-label={`Receipt for ${e.expenseNumber}`}
                            title={e.receipt.fileName}
                          >
                            <FileText className="w-4 h-4" />
                          </a>
                        )}
                        {canApprove && state === 'waiting' && (
                          <>
                            <button
                              className="btn-primary text-xs py-1.5 px-3"
                              disabled={busy}
                              onClick={() => actions.decide.mutate({ id: e.id, action: 'approve' })}
                            >
                              <Check className="w-3.5 h-3.5 mr-1" />
                              Approve
                            </button>
                            <button className="btn-secondary text-xs py-1.5 px-3" disabled={busy} onClick={() => setRejecting(e)}>
                              <X className="w-3.5 h-3.5 mr-1" />
                              Reject
                            </button>
                          </>
                        )}
                        {canApprove && e.status === 'APPROVED' && !e.reimbursedAt && (
                          <button
                            className="p-1.5 rounded-lg text-gray-500 hover:bg-gray-100"
                            title="Undo approval"
                            aria-label={`Undo approval of ${e.expenseNumber}`}
                            disabled={busy}
                            onClick={() => actions.decide.mutate({ id: e.id, action: 'undo-approval' })}
                          >
                            <RotateCcw className="w-4 h-4" />
                          </button>
                        )}
                        {open && (mine || canApprove) && (
                          <>
                            <button
                              className="p-1.5 rounded-lg text-gray-500 hover:bg-gray-100"
                              aria-label={`Edit ${e.expenseNumber}`}
                              onClick={() => setForm({ expense: e })}
                            >
                              <Pencil className="w-4 h-4" />
                            </button>
                            <button
                              className="p-1.5 rounded-lg text-gray-500 hover:text-red-600 hover:bg-red-50"
                              aria-label={`Delete ${e.expenseNumber}`}
                              disabled={busy}
                              onClick={() => setRemoving(e)}
                            >
                              <Trash2 className="w-4 h-4" />
                            </button>
                          </>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </Card>

      {form && <ExpenseForm expense={form.expense} onClose={() => setForm(null)} />}
      {rejecting && (
        <RejectForm
          expense={rejecting}
          pending={actions.decide.isPending}
          onClose={() => setRejecting(null)}
          onReject={(reason) =>
            actions.decide.mutate({ id: rejecting.id, action: 'reject', reason }, { onSuccess: () => setRejecting(null) })
          }
        />
      )}
      {removing && (
        <FormModal
          title={`Delete ${removing.expenseNumber}?`}
          onClose={() => setRemoving(null)}
          onSubmit={() => actions.remove.mutate(removing.id, { onSettled: () => setRemoving(null) })}
          submitLabel="Delete expense"
          pending={actions.remove.isPending}
        >
          <p className="text-sm text-gray-600">
            This deletes the {formatMoney(num(removing.amount))} expense at {removing.merchant || removing.description} and its receipt for
            good. It isn&apos;t in the ledger.
          </p>
        </FormModal>
      )}
      {paying && (
        <PayBackForm
          expenses={chosen}
          total={sum(chosen)}
          onClose={() => setPaying(false)}
          onPaid={() => {
            setPaying(false);
            setPicked([]);
          }}
        />
      )}
    </div>
  );
}

function RejectForm({
  expense,
  pending,
  onClose,
  onReject,
}: {
  expense: Expense;
  pending: boolean;
  onClose: () => void;
  onReject: (reason: string) => void;
}) {
  const [reason, setReason] = useState('');
  return (
    <FormModal
      title={`Reject ${expense.expenseNumber}`}
      onClose={onClose}
      onSubmit={() => onReject(reason.trim())}
      submitLabel="Reject expense"
      pending={pending}
      disabled={!reason.trim()}
    >
      <Field label="What needs to change">
        <textarea aria-label="Reason" className="input" rows={3} maxLength={1000} value={reason} onChange={(e) => setReason(e.target.value)} />
      </Field>
    </FormModal>
  );
}

function PayBackForm({
  expenses,
  total,
  onClose,
  onPaid,
}: {
  expenses: Expense[];
  total: number;
  onClose: () => void;
  onPaid: () => void;
}) {
  const { reimburse } = useExpenseActions();
  const [paidFromAccountId, setPaidFrom] = useState('');
  const [date, setDate] = useState(today());
  return (
    <FormModal
      title={`Pay back ${formatMoney(total)}`}
      onClose={onClose}
      onSubmit={() => reimburse.mutate({ ids: expenses.map((e) => e.id), paidFromAccountId, date }, { onSuccess: onPaid })}
      submitLabel="Record as paid back"
      pending={reimburse.isPending}
      error={reimburse.error}
      disabled={!paidFromAccountId || !date}
    >
      <p className="text-sm text-gray-600">
        This records a payment you already made for {expenses.length} expense{expenses.length === 1 ? '' : 's'}. It does not send money.
      </p>
      <Field label="Paid from">
        <AccountSelect label="Paid from" value={paidFromAccountId} onChange={setPaidFrom} filter={isMoneyAccount} />
      </Field>
      <Field label="Date paid">
        <input aria-label="Date paid" type="date" className="input" value={date} onChange={(e) => setDate(e.target.value)} />
      </Field>
    </FormModal>
  );
}
