import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { API_BASE, apiFetch } from '../lib/api';
import { useAuth } from '../stores/authStore';

export type ReceiptStatus = 'NEW' | 'ATTACHED' | 'EXPENSED' | 'DISMISSED';
export type ReceiptOwner = 'COMPANY' | 'PERSONAL' | 'UNSURE';

export type InboxReceipt = {
  id: string;
  status: ReceiptStatus;
  kind: 'RECEIPT' | 'INVOICE' | 'REFUND' | 'OTHER';
  owner: ReceiptOwner;
  vendor: string | null;
  sender: string | null;
  subject: string | null;
  docNumber: string | null;
  docDate: string;
  amount: string | number | null;
  currency: string;
  paidWith: string | null;
  note: string | null;
  files: { id: string; fileName: string; mimeType: string; fileSize: number }[];
  bankTransaction: { id: string; transactionDate: string; description: string | null; amount: string | number } | null;
  suggestion?: {
    bankTransactionId: string;
    sure: 'high' | 'medium';
    why: 'number' | 'vendor' | 'card' | 'amount';
    date: string;
    description: string | null;
    amount: string | number;
  } | null;
};

export type ReceiptList = {
  items: InboxReceipt[];
  counts: Record<ReceiptStatus, number>;
  mailbox: string | null;
  feed?: { mailbox: string; checkedAt: string } | null;
};

export type MissingLine = {
  id: string;
  transactionDate: string;
  description: string | null;
  amount: string | number;
  why: string | null;
  categoryAccount: { id: string; accountNumber: string; name: string } | null;
};

export function useReceipts(status: ReceiptStatus) {
  const orgId = useAuth((s) => s.user?.organizationId);
  return useQuery({
    queryKey: ['receipts', orgId, status],
    queryFn: () => apiFetch<ReceiptList>(`/organizations/${orgId}/receipts?status=${status}`),
    enabled: !!orgId,
  });
}

export function useMissingReceipts() {
  const orgId = useAuth((s) => s.user?.organizationId);
  return useQuery({
    queryKey: ['receipts', orgId, 'missing'],
    queryFn: () => apiFetch<{ items: MissingLine[]; total: number }>(`/organizations/${orgId}/receipts/missing`),
    enabled: !!orgId,
  });
}

export function useReceiptActions() {
  const orgId = useAuth((s) => s.user?.organizationId);
  const qc = useQueryClient();
  const base = `/organizations/${orgId}/receipts`;
  const send = <T,>(path: string, method: string, body: unknown = {}) =>
    apiFetch<T>(`${base}${path}`, { method, body: JSON.stringify(body) });
  const onSuccess = () => {
    for (const key of ['receipts', 'expenses']) qc.invalidateQueries({ queryKey: [key, orgId] });
  };
  return {
    fileUrl: (id: string, fileId: string) => `${API_BASE}${base}/${id}/files/${fileId}`,
    attach: useMutation({
      mutationFn: (pairs: { receiptId: string; bankTransactionId: string }[]) =>
        send<{ attached: number; skipped: { receiptId: string; reason: string }[] }>('/attach', 'POST', { pairs }),
      onSuccess,
    }),
    change: useMutation({
      mutationFn: ({ id, ...body }: { id: string; owner?: ReceiptOwner; amount?: number; vendor?: string; date?: string }) =>
        send(`/${id}`, 'PUT', body),
      onSuccess,
    }),
    move: useMutation({
      mutationFn: ({ id, action }: { id: string; action: 'dismiss' | 'release' }) => send(`/${id}/${action}`, 'POST'),
      onSuccess,
    }),
    expense: useMutation({
      mutationFn: ({ id, ...body }: { id: string; accountId: string; reimbursable: boolean; paidFromAccountId?: string }) =>
        send(`/${id}/expense`, 'POST', body),
      onSuccess,
    }),
    check: useMutation({
      mutationFn: () => send<{ read: number; added: number; duplicates: number; leftOut: number }>('/check', 'POST'),
      onSuccess,
    }),
  };
}
