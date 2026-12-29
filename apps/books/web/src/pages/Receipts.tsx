import { useState } from 'react';
import { Check, FileText, Loader2, Pencil, Receipt as ReceiptIcon, RefreshCw, RotateCcw, X } from 'lucide-react';
import { Card, Field, FormModal, PageHeader, TabBar } from '../components/ui';
import { AccountSelect } from '../components/forms/AccountSelect';
import { isMoneyAccount, isSpendAccount } from '../hooks/useAccounts';
import { num } from '../hooks/useOrgList';
import {
  useMissingReceipts,
  useReceiptActions,
  useReceipts,
  type InboxReceipt,
  type ReceiptOwner,
  type ReceiptStatus,
} from '../hooks/useReceipts';
import { formatDate, formatMoney } from '../lib/format';

const WHY = { number: 'same order number', vendor: 'same vendor', card: 'same card and day', amount: 'same day' };
const OWNERS: [ReceiptOwner, string][] = [
  ['COMPANY', 'Company'],
  ['PERSONAL', 'Personal'],
  ['UNSURE', 'Not sure'],
];
const KINDS: Record<InboxReceipt['kind'], string> = { RECEIPT: '', INVOICE: 'Bill', REFUND: 'Refund', OTHER: 'Not sure it is a receipt' };
const LINE_NOTES: Record<string, string> = {
  person: 'Paid to a person: add what it was for',
  personal: 'Looks personal',
  transfer: 'Looks like a transfer, card or loan payment',
};
const EMPTY: Record<string, string> = {
  NEW: 'No receipts waiting.',
  ATTACHED: 'No receipts attached yet.',
  EXPENSED: 'No receipts were turned into expenses.',
  DISMISSED: 'Nothing set aside.',
  MISSING: 'Every payment has a receipt.',
};

const LATE = 3 * 3_600_000;

type TabKey = ReceiptStatus | 'MISSING';

export function Receipts() {
  const [tab, setTab] = useState<TabKey>('NEW');
  const list = useReceipts(tab === 'MISSING' ? 'NEW' : tab);
  const missing = useMissingReceipts();
  const actions = useReceiptActions();
  const [ticked, setTicked] = useState<Record<string, boolean>>({});
  const [editing, setEditing] = useState<InboxReceipt | null>(null);
  const [expensing, setExpensing] = useState<InboxReceipt | null>(null);

  const rows = tab === 'MISSING' ? [] : list.data?.items ?? [];
  const counts = list.data?.counts;
  const sure = rows.filter((r) => r.suggestion?.sure === 'high');
  const chosen = rows.filter((r) => r.suggestion && ticked[r.id]);
  const busy = actions.attach.isPending || actions.move.isPending || actions.change.isPending;
  const failure = actions.attach.error || actions.move.error || actions.change.error || actions.check.error;
  const attach = (picked: InboxReceipt[]) =>
    actions.attach.mutate(
      picked.map((r) => ({ receiptId: r.id, bankTransactionId: r.suggestion!.bankTransactionId })),
      { onSuccess: () => setTicked({}) },
    );
  const loading = tab === 'MISSING' ? missing.isLoading : list.isLoading;
  const broken = (tab === 'MISSING' ? missing.error : list.error) as Error | null;
  const isEmpty = tab === 'MISSING' ? !missing.data?.items.length : !rows.length;

  return (
    <div>
      <PageHeader
        title="Receipts"
        subtitle="Put a receipt behind every payment. Nothing here changes the ledger."
        actions={
          list.data?.mailbox ? (
            <button className="btn-secondary" onClick={() => actions.check.mutate()} disabled={actions.check.isPending}>
              {actions.check.isPending ? <Loader2 className="w-4 h-4 mr-2 animate-spin" /> : <RefreshCw className="w-4 h-4 mr-2" />}
              Check {list.data.mailbox}
            </button>
          ) : undefined
        }
      />

      {list.data?.feed && (
        <p className={`mb-4 text-sm ${Date.now() - Date.parse(list.data.feed.checkedAt) > LATE ? 'text-amber-700' : 'text-gray-500'}`}>
          New receipts come from {list.data.feed.mailbox}. Last checked{' '}
          {new Date(list.data.feed.checkedAt).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}.
        </p>
      )}
      {actions.check.data && (
        <p className="mb-4 text-sm text-gray-700 bg-primary-50 border border-primary-100 rounded-lg px-4 py-2">
          Opened {actions.check.data.read} emails that look like receipts: {actions.check.data.added} new receipts, {actions.check.data.leftOut} left out.
        </p>
      )}
      {actions.attach.data && (
        <p className="mb-4 text-sm text-gray-700 bg-primary-50 border border-primary-100 rounded-lg px-4 py-2">
          Attached {actions.attach.data.attached}.
          {actions.attach.data.skipped.length > 0 && ` ${actions.attach.data.skipped.length} skipped: ${actions.attach.data.skipped[0].reason}.`}
        </p>
      )}
      {failure && <p className="text-sm text-red-600 mb-4">{(failure as Error).message}</p>}

      <Card>
        <div className="px-4 pt-2 flex items-center justify-between gap-4 flex-wrap">
          <TabBar
            tabs={[
              { key: 'NEW', label: 'To match', count: counts?.NEW },
              { key: 'MISSING', label: 'No receipt', count: missing.data?.total },
              { key: 'ATTACHED', label: 'Attached', count: counts?.ATTACHED },
              { key: 'EXPENSED', label: 'Expenses', count: counts?.EXPENSED },
              { key: 'DISMISSED', label: 'Set aside', count: counts?.DISMISSED },
            ]}
            active={tab}
            onChange={(k) => {
              setTab(k as TabKey);
              setTicked({});
            }}
          />
          {tab === 'NEW' && (chosen.length > 0 || sure.length > 0) && (
            <button className="btn-primary text-sm" disabled={busy} onClick={() => attach(chosen.length ? chosen : sure)}>
              <Check className="w-4 h-4 mr-1" />
              {chosen.length ? `Attach ${chosen.length} ticked` : `Attach ${sure.length} sure ${sure.length === 1 ? 'match' : 'matches'}`}
            </button>
          )}
        </div>
        <div className="overflow-x-auto">
          <table className="min-w-full">
            <thead>
              <tr className="border-b border-gray-200 text-xs font-semibold uppercase tracking-wider text-gray-500 bg-gray-50">
                {tab === 'NEW' && <th className="px-4 py-2.5 w-8" />}
                <th className="px-4 py-2.5 text-left">Date</th>
                <th className="px-4 py-2.5 text-left">{tab === 'MISSING' ? 'Payment' : 'Receipt'}</th>
                <th className="px-4 py-2.5 text-right">Amount</th>
                <th className="px-4 py-2.5 text-left">{tab === 'MISSING' ? 'Account' : 'Whose'}</th>
                <th className="px-4 py-2.5 text-left">{tab === 'MISSING' ? 'Note' : 'Bank line'}</th>
                {tab !== 'MISSING' && <th className="px-4 py-2.5 text-right">Action</th>}
              </tr>
            </thead>
            <tbody>
              {(loading || broken || isEmpty) && (
                <tr>
                  <td colSpan={7} className="px-4 py-10 text-center text-sm text-gray-500">
                    {loading ? (
                      <Loader2 className="w-5 h-5 animate-spin inline" />
                    ) : broken ? (
                      <span className="text-red-600">{broken.message || 'Receipts could not be loaded.'}</span>
                    ) : (
                      EMPTY[tab]
                    )}
                  </td>
                </tr>
              )}
              {tab === 'MISSING' &&
                missing.data?.items.map((l) => (
                  <tr key={l.id} className="border-b border-gray-100 last:border-0">
                    <td className="px-4 py-2.5 text-sm text-gray-500 whitespace-nowrap">{formatDate(l.transactionDate)}</td>
                    <td className="px-4 py-2.5 text-sm text-gray-900">{l.description}</td>
                    <td className="px-4 py-2.5 text-sm text-right tabular-nums">{formatMoney(num(l.amount))}</td>
                    <td className="px-4 py-2.5 text-sm text-gray-600">{l.categoryAccount?.name ?? '-'}</td>
                    <td className="px-4 py-2.5 text-sm text-gray-600">{LINE_NOTES[l.why ?? ''] ?? ''}</td>
                  </tr>
                ))}
              {rows.map((r) => {
                const name = r.vendor ?? r.sender ?? 'Unknown';
                const line = r.bankTransaction ?? (r.suggestion && { ...r.suggestion, transactionDate: r.suggestion.date });
                return (
                  <tr key={r.id} className="border-b border-gray-100 last:border-0 hover:bg-gray-50">
                    {tab === 'NEW' && (
                      <td className="px-4 py-2.5">
                        {r.suggestion && (
                          <input
                            type="checkbox"
                            aria-label={`Attach ${name}`}
                            checked={!!ticked[r.id]}
                            onChange={() => setTicked((t) => ({ ...t, [r.id]: !t[r.id] }))}
                          />
                        )}
                      </td>
                    )}
                    <td className="px-4 py-2.5 text-sm text-gray-500 whitespace-nowrap">{formatDate(r.docDate)}</td>
                    <td className="px-4 py-2.5 text-sm">
                      <p className="font-medium text-gray-900">{name}</p>
                      <p className="text-xs text-gray-500">
                        {[KINDS[r.kind], r.docNumber, r.paidWith, r.sender].filter(Boolean).join(' · ')}
                      </p>
                      {r.note && <p className="text-xs text-amber-700">{r.note}</p>}
                    </td>
                    <td className="px-4 py-2.5 text-sm text-right tabular-nums">
                      {r.amount === null ? (
                        <span className="text-amber-700">Not read</span>
                      ) : r.currency === 'USD' ? (
                        formatMoney(num(r.amount))
                      ) : (
                        `${num(r.amount).toFixed(2)} ${r.currency}`
                      )}
                    </td>
                    <td className="px-4 py-2.5 text-sm">
                      <select
                        aria-label={`Whose is ${name}`}
                        className="input text-sm py-1"
                        value={r.owner}
                        disabled={busy}
                        onChange={(e) => actions.change.mutate({ id: r.id, owner: e.target.value as ReceiptOwner })}
                      >
                        {OWNERS.map(([value, label]) => (
                          <option key={value} value={value}>
                            {label}
                          </option>
                        ))}
                      </select>
                    </td>
                    <td className="px-4 py-2.5 text-sm text-gray-600">
                      {line ? (
                        <>
                          <p className="max-w-xs truncate" title={line.description ?? ''}>
                            {formatDate(line.transactionDate)} {line.description}
                          </p>
                          {r.suggestion && (
                            <p className={`text-xs ${r.suggestion.sure === 'high' ? 'text-green-700' : 'text-amber-700'}`}>
                              {r.suggestion.sure === 'high' ? 'Sure' : 'Likely'}, same amount and {WHY[r.suggestion.why]}
                            </p>
                          )}
                        </>
                      ) : (
                        <span className="text-gray-400">{r.status === 'NEW' ? 'No matching payment' : '-'}</span>
                      )}
                    </td>
                    <td className="px-4 py-2.5 text-right whitespace-nowrap">
                      <div className="inline-flex gap-1 items-center">
                        {r.files.map((f) => (
                          <a
                            key={f.id}
                            className="p-1.5 rounded-lg text-gray-500 hover:bg-gray-100"
                            href={actions.fileUrl(r.id, f.id)}
                            target="_blank"
                            rel="noreferrer"
                            aria-label={`Open ${f.fileName}`}
                            title={f.fileName}
                          >
                            <FileText className="w-4 h-4" />
                          </a>
                        ))}
                        {r.status === 'NEW' ? (
                          <>
                            {r.suggestion && (
                              <button className="btn-primary text-xs py-1.5 px-3" disabled={busy} onClick={() => attach([r])}>
                                Attach
                              </button>
                            )}
                            {!r.suggestion && r.kind !== 'REFUND' && r.amount !== null && (
                              <button className="btn-secondary text-xs py-1.5 px-3" disabled={busy} onClick={() => setExpensing(r)}>
                                <ReceiptIcon className="w-3.5 h-3.5 mr-1" />
                                Make expense
                              </button>
                            )}
                            <button
                              className="p-1.5 rounded-lg text-gray-500 hover:bg-gray-100"
                              aria-label={`Edit ${name}`}
                              onClick={() => setEditing(r)}
                            >
                              <Pencil className="w-4 h-4" />
                            </button>
                            <button
                              className="p-1.5 rounded-lg text-gray-500 hover:bg-gray-100"
                              aria-label={`Set aside ${name}`}
                              title="Set aside"
                              disabled={busy}
                              onClick={() => actions.move.mutate({ id: r.id, action: 'dismiss' })}
                            >
                              <X className="w-4 h-4" />
                            </button>
                          </>
                        ) : (
                          <button
                            className="p-1.5 rounded-lg text-gray-500 hover:bg-gray-100"
                            aria-label={`Put back ${name}`}
                            title="Put back to match"
                            disabled={busy}
                            onClick={() => actions.move.mutate({ id: r.id, action: 'release' })}
                          >
                            <RotateCcw className="w-4 h-4" />
                          </button>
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

      {editing && <EditForm receipt={editing} onClose={() => setEditing(null)} />}
      {expensing && <ExpenseFromReceipt receipt={expensing} onClose={() => setExpensing(null)} />}
    </div>
  );
}

function EditForm({ receipt, onClose }: { receipt: InboxReceipt; onClose: () => void }) {
  const { change } = useReceiptActions();
  const [vendor, setVendor] = useState(receipt.vendor ?? '');
  const [amount, setAmount] = useState(receipt.amount === null ? '' : num(receipt.amount).toFixed(2));
  const [date, setDate] = useState(receipt.docDate.slice(0, 10));
  const value = Number(amount);
  return (
    <FormModal
      title="Correct this receipt"
      onClose={onClose}
      onSubmit={() =>
        change.mutate({ id: receipt.id, vendor: vendor.trim(), date, ...(amount && { amount: value }) }, { onSuccess: onClose })
      }
      submitLabel="Save"
      pending={change.isPending}
      error={change.error}
      disabled={!vendor.trim() || !date || (!!amount && !(value > 0))}
    >
      <Field label="Vendor">
        <input aria-label="Vendor" className="input" maxLength={120} value={vendor} onChange={(e) => setVendor(e.target.value)} />
      </Field>
      <Field label="Amount charged">
        <input aria-label="Amount" className="input" type="number" step="0.01" min="0.01" value={amount} onChange={(e) => setAmount(e.target.value)} />
      </Field>
      <Field label="Date">
        <input aria-label="Date" className="input" type="date" value={date} onChange={(e) => setDate(e.target.value)} />
      </Field>
    </FormModal>
  );
}

function ExpenseFromReceipt({ receipt, onClose }: { receipt: InboxReceipt; onClose: () => void }) {
  const { expense } = useReceiptActions();
  const [accountId, setAccountId] = useState('');
  const [reimbursable, setReimbursable] = useState(true);
  const [paidFromAccountId, setPaidFrom] = useState('');
  return (
    <FormModal
      title="Make an expense from this receipt"
      onClose={onClose}
      onSubmit={() =>
        expense.mutate(
          { id: receipt.id, accountId, reimbursable, ...(!reimbursable && { paidFromAccountId }) },
          { onSuccess: onClose },
        )
      }
      submitLabel="Submit expense"
      pending={expense.isPending}
      error={expense.error}
      disabled={!accountId || (!reimbursable && !paidFromAccountId)}
    >
      <p className="text-sm text-gray-600">
        {receipt.vendor ?? receipt.sender}, {formatMoney(num(receipt.amount))}, {formatDate(receipt.docDate)}. It waits for approval on Expenses.
      </p>
      <Field label="What it was for">
        <AccountSelect label="Expense account" value={accountId} onChange={setAccountId} filter={isSpendAccount} />
      </Field>
      <label className="flex items-center gap-2 text-sm text-gray-700">
        <input type="checkbox" checked={reimbursable} onChange={(e) => setReimbursable(e.target.checked)} />
        Someone paid this themselves and is owed it back
      </label>
      {!reimbursable && (
        <Field label="Paid from">
          <AccountSelect label="Paid from" value={paidFromAccountId} onChange={setPaidFrom} filter={isMoneyAccount} />
        </Field>
      )}
    </FormModal>
  );
}
