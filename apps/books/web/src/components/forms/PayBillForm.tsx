import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { FormModal, Field } from '../ui';
import { AccountSelect } from './AccountSelect';
import { isMoneyAccount } from '../../hooks/useAccounts';
import { num } from '../../hooks/useOrgList';
import type { Bill } from '../../hooks/useBills';
import { apiFetch } from '../../lib/api';
import { today } from '../../lib/format';
import { useAuth } from '../../stores/authStore';

export function PayBillForm({ bill, onClose }: { bill: Bill; onClose: () => void }) {
  const orgId = useAuth((s) => s.user?.organizationId);
  const qc = useQueryClient();
  const [amount, setAmount] = useState(num(bill.amountDue).toFixed(2));
  const [paymentDate, setPaymentDate] = useState(today());
  const [payFromAccountId, setPayFrom] = useState('');
  const [reference, setReference] = useState('');

  const pay = useMutation({
    mutationFn: () =>
      apiFetch(`/organizations/${orgId}/bills/${bill.id}/payment`, {
        method: 'POST',
        body: JSON.stringify({ amount: Number(amount), paymentDate, payFromAccountId, reference: reference.trim() || undefined }),
      }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['bills', orgId] });
      qc.invalidateQueries({ queryKey: ['journals', orgId] });
      onClose();
    },
  });

  return (
    <FormModal
      title={`Record payment for ${bill.billNumber}`}
      onClose={onClose}
      onSubmit={() => pay.mutate()}
      submitLabel="Record payment"
      pending={pay.isPending}
      error={pay.error}
      disabled={!(Number(amount) > 0) || !payFromAccountId}
    >
      <p className="text-sm text-gray-600">This records a payment you already made. It does not send money.</p>
      <Field label="Amount">
        <input aria-label="Amount" type="number" min="0.01" step="0.01" className="input" value={amount} onChange={(e) => setAmount(e.target.value)} />
      </Field>
      <Field label="Date paid">
        <input aria-label="Date paid" type="date" className="input" value={paymentDate} onChange={(e) => setPaymentDate(e.target.value)} />
      </Field>
      <Field label="Paid from">
        <AccountSelect label="Paid from" value={payFromAccountId} onChange={setPayFrom} filter={isMoneyAccount} />
      </Field>
      <Field label="Check or reference number">
        <input className="input" value={reference} maxLength={50} onChange={(e) => setReference(e.target.value)} />
      </Field>
    </FormModal>
  );
}
