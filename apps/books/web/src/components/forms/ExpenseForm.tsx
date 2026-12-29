import { useState } from 'react';
import { FormModal, Field } from '../ui';
import { AccountSelect } from './AccountSelect';
import { isMoneyAccount, isSpendAccount } from '../../hooks/useAccounts';
import { useExpenseActions, type Expense } from '../../hooks/useExpenses';
import { num } from '../../hooks/useOrgList';
import { today } from '../../lib/format';

const LIMIT = 3 * 1024 * 1024;

function readBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(',')[1] ?? '');
    reader.onerror = () => reject(new Error('That file could not be read.'));
    reader.readAsDataURL(file);
  });
}

export function ExpenseForm({ expense, onClose }: { expense?: Expense; onClose: () => void }) {
  const { save } = useExpenseActions();
  const [f, setF] = useState({
    expenseDate: expense?.expenseDate.slice(0, 10) ?? today(),
    merchant: expense?.merchant ?? expense?.description ?? '',
    amount: expense ? num(expense.amount).toFixed(2) : '',
    accountId: expense?.accountId ?? '',
    reimbursable: expense?.reimbursable ?? false,
    paidFromAccountId: expense?.paidFromAccountId ?? '',
    notes: expense?.notes ?? '',
  });
  const [file, setFile] = useState<File | null>(null);
  const [removeReceipt, setRemoveReceipt] = useState(false);
  const [fileError, setFileError] = useState<Error | null>(null);
  const set = (patch: Partial<typeof f>) => setF((prev) => ({ ...prev, ...patch }));

  const pickFile = (picked: File | null) => {
    setFileError(picked && picked.size > LIMIT ? new Error('Receipts can be up to 3 MB.') : null);
    setFile(picked && picked.size <= LIMIT ? picked : null);
  };

  const submit = async () => {
    try {
      const receipt = file ? { fileName: file.name, mimeType: file.type, base64: await readBase64(file) } : undefined;
      save.mutate(
        {
          id: expense?.id,
          payload: {
            expenseDate: f.expenseDate,
            merchant: f.merchant.trim(),
            amount: Number(f.amount),
            accountId: f.accountId,
            reimbursable: f.reimbursable,
            paidFromAccountId: f.reimbursable ? undefined : f.paidFromAccountId,
            notes: f.notes.trim() || undefined,
            receipt,
            ...(expense && removeReceipt && !receipt && { removeReceipt: true }),
          },
        },
        { onSuccess: onClose },
      );
    } catch (e) {
      setFileError(e as Error);
    }
  };

  const ready =
    !!f.merchant.trim() && Number(f.amount) > 0 && !!f.expenseDate && !!f.accountId && (f.reimbursable || !!f.paidFromAccountId);

  return (
    <FormModal
      title={expense ? `Edit ${expense.expenseNumber}` : 'New expense'}
      onClose={onClose}
      onSubmit={submit}
      submitLabel={expense ? 'Save expense' : 'Submit expense'}
      pending={save.isPending}
      error={fileError ?? save.error}
      disabled={!ready}
    >
      <Field label="Where the money was spent">
        <input aria-label="Merchant" className="input" value={f.merchant} maxLength={200} autoFocus onChange={(e) => set({ merchant: e.target.value })} />
      </Field>
      <div className="grid grid-cols-2 gap-3">
        <Field label="Amount">
          <input aria-label="Amount" type="number" min="0.01" step="0.01" className="input" value={f.amount} onChange={(e) => set({ amount: e.target.value })} />
        </Field>
        <Field label="Date">
          <input aria-label="Date" type="date" className="input" value={f.expenseDate} onChange={(e) => set({ expenseDate: e.target.value })} />
        </Field>
      </div>
      <Field label="Expense account">
        <AccountSelect label="Expense account" value={f.accountId} onChange={(accountId) => set({ accountId })} filter={isSpendAccount} />
      </Field>
      <fieldset className="space-y-2">
        <legend className="label">Who paid</legend>
        <label className="flex items-center gap-2 text-sm">
          <input type="radio" name="who-paid" checked={!f.reimbursable} onChange={() => set({ reimbursable: false })} />
          The company
        </label>
        <label className="flex items-center gap-2 text-sm">
          <input type="radio" name="who-paid" checked={f.reimbursable} onChange={() => set({ reimbursable: true })} />
          I paid and need to be paid back
        </label>
      </fieldset>
      {!f.reimbursable && (
        <Field label="Paid from">
          <AccountSelect label="Paid from" value={f.paidFromAccountId} onChange={(paidFromAccountId) => set({ paidFromAccountId })} filter={isMoneyAccount} />
        </Field>
      )}
      <Field label="Receipt (photo or PDF, up to 3 MB)">
        <input
          aria-label="Receipt"
          type="file"
          accept="image/jpeg,image/png,image/webp,image/heic,application/pdf"
          className="block w-full text-sm"
          onChange={(e) => pickFile(e.target.files?.[0] ?? null)}
        />
        {expense?.receipt && !file && (
          <label className="flex items-center gap-2 text-sm text-gray-600 mt-2">
            <input type="checkbox" checked={removeReceipt} onChange={(e) => setRemoveReceipt(e.target.checked)} />
            Remove {expense.receipt.fileName}
          </label>
        )}
      </Field>
      <Field label="Notes">
        <textarea className="input" rows={2} maxLength={2000} value={f.notes} onChange={(e) => set({ notes: e.target.value })} />
      </Field>
    </FormModal>
  );
}
