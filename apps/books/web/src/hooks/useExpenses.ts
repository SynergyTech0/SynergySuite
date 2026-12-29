import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { API_BASE, apiFetch } from '../lib/api';
import { useAuth } from '../stores/authStore';

export type Expense = {
  id: string;
  expenseNumber: string;
  expenseDate: string;
  merchant: string | null;
  description: string;
  amount: string | number;
  status: string;
  notes: string | null;
  accountId: string | null;
  account: { id: string; accountNumber: string; name: string } | null;
  paidFromAccountId: string | null;
  reimbursable: boolean;
  submittedBy: string | null;
  approvedBy: string | null;
  decisionNote: string | null;
  reimbursedAt: string | null;
  reimbursementBatch: string | null;
  createdBy: string;
  receipt: { fileName: string; mimeType: string; fileSize: number } | null;
};

export type ExpensePayload = {
  expenseDate: string;
  amount: number;
  merchant: string;
  accountId: string;
  reimbursable: boolean;
  paidFromAccountId?: string;
  notes?: string;
  receipt?: { fileName: string; mimeType: string; base64: string };
  removeReceipt?: boolean;
};

export function useExpenses() {
  const orgId = useAuth((s) => s.user?.organizationId);
  return useQuery({
    queryKey: ['expenses', orgId],
    queryFn: () => apiFetch<{ items: Expense[]; total: number; canApprove: boolean }>(`/organizations/${orgId}/expenses`),
    enabled: !!orgId,
  });
}

export function useExpenseActions() {
  const orgId = useAuth((s) => s.user?.organizationId);
  const qc = useQueryClient();
  const base = `/organizations/${orgId}/expenses`;
  const onSuccess = () => {
    for (const key of ['expenses', 'journals', 'accounts']) qc.invalidateQueries({ queryKey: [key, orgId] });
  };
  const send = (path: string, method: string, body: unknown = {}) =>
    apiFetch(`${base}${path}`, { method, body: JSON.stringify(body) });

  return {
    receiptUrl: (id: string) => `${API_BASE}${base}/${id}/receipt`,
    save: useMutation({
      mutationFn: ({ id, payload }: { id?: string; payload: ExpensePayload }) =>
        id ? send(`/${id}`, 'PUT', payload) : send('', 'POST', payload),
      onSuccess,
    }),
    decide: useMutation({
      mutationFn: ({ id, action, reason }: { id: string; action: 'approve' | 'reject' | 'undo-approval'; reason?: string }) =>
        send(`/${id}/${action}`, 'PUT', action === 'reject' ? { reason } : {}),
      onSuccess,
    }),
    remove: useMutation({ mutationFn: (id: string) => send(`/${id}`, 'DELETE'), onSuccess }),
    reimburse: useMutation({
      mutationFn: (payload: { ids: string[]; paidFromAccountId: string; date: string }) => send('/reimburse', 'POST', payload),
      onSuccess,
    }),
  };
}
