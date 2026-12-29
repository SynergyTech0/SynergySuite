import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiFetch } from '../lib/api';
import { useAuth } from '../stores/authStore';

export type QuoteDefaults = {
  validDays: number;
  netDays: number;
  unitPrice: number;
  notes: string;
  terms: string;
  footer: string;
  phone: string;
  email: string;
  website: string;
  logoUrl: string;
};

export type ApiEstimateLine = {
  id: string;
  lineNumber: number;
  description: string;
  quantity: string | number;
  unitPrice: string | number;
  amount: string | number;
};

export type ApiEstimate = {
  id: string;
  estimateNumber: string;
  estimateDate: string;
  expiryDate: string;
  subject?: string | null;
  description?: string | null;
  notes?: string | null;
  terms?: string | null;
  status: string;
  subtotal: string | number;
  tax: string | number;
  total: string | number;
  currency: string;
  acceptedBy?: string | null;
  acceptedAt?: string | null;
  convertedToInvoiceId?: string | null;
  customer?: {
    id: string;
    name: string;
    email?: string | null;
    phone?: string | null;
    billingAddress?: unknown;
  } | null;
  lineItems: ApiEstimateLine[];
};

export type NewEstimatePayload = {
  customerId: string;
  subject?: string;
  description?: string;
  estimateDate: string;
  expiryDate: string;
  notes?: string;
  terms?: string;
  taxRate?: number;
  lineItems: { description: string; quantity: number; unitPrice: number }[];
};

export function useQuoteDefaults() {
  const orgId = useAuth((s) => s.user?.organizationId);
  return useQuery({
    queryKey: ['quote-defaults', orgId],
    queryFn: () => apiFetch<QuoteDefaults>(`/organizations/${orgId}/estimates/defaults`),
    enabled: !!orgId,
  });
}

export function useSaveQuoteDefaults() {
  const orgId = useAuth((s) => s.user?.organizationId);
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (payload: Partial<QuoteDefaults>) =>
      apiFetch<QuoteDefaults>(`/organizations/${orgId}/estimates/defaults`, {
        method: 'PUT',
        body: JSON.stringify(payload),
      }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['quote-defaults', orgId] }),
  });
}

export function useEstimates(status?: string) {
  const orgId = useAuth((s) => s.user?.organizationId);
  const qs = status && status !== 'ALL' ? `?status=${encodeURIComponent(status)}` : '';
  return useQuery({
    queryKey: ['estimates', orgId, status ?? 'ALL'],
    queryFn: () => apiFetch<ApiEstimate[]>(`/organizations/${orgId}/estimates${qs}`),
    enabled: !!orgId,
  });
}

export function useEstimate(id?: string) {
  const orgId = useAuth((s) => s.user?.organizationId);
  return useQuery({
    queryKey: ['estimate', orgId, id],
    queryFn: () => apiFetch<ApiEstimate>(`/organizations/${orgId}/estimates/${id}`),
    enabled: !!orgId && !!id,
  });
}

export function useCreateEstimate() {
  const orgId = useAuth((s) => s.user?.organizationId);
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (payload: NewEstimatePayload) =>
      apiFetch<ApiEstimate>(`/organizations/${orgId}/estimates`, {
        method: 'POST',
        body: JSON.stringify(payload),
      }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['estimates', orgId] }),
  });
}

export function useSetEstimateStatus() {
  const orgId = useAuth((s) => s.user?.organizationId);
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, status, acceptedBy }: { id: string; status: string; acceptedBy?: string }) =>
      apiFetch<ApiEstimate>(`/organizations/${orgId}/estimates/${id}/status`, {
        method: 'PUT',
        body: JSON.stringify({ status, acceptedBy }),
      }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['estimates', orgId] });
      qc.invalidateQueries({ queryKey: ['estimate', orgId] });
    },
  });
}

export function useConvertEstimate() {
  const orgId = useAuth((s) => s.user?.organizationId);
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, invoiceDate }: { id: string; invoiceDate?: string }) =>
      apiFetch<{ id: string; invoiceNumber: string }>(`/organizations/${orgId}/estimates/${id}/convert-to-invoice`, {
        method: 'POST',
        body: JSON.stringify(invoiceDate ? { invoiceDate } : {}),
      }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['estimates', orgId] });
      qc.invalidateQueries({ queryKey: ['invoices', orgId] });
    },
  });
}

export function useDeleteEstimate() {
  const orgId = useAuth((s) => s.user?.organizationId);
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => apiFetch<void>(`/organizations/${orgId}/estimates/${id}`, { method: 'DELETE' }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['estimates', orgId] }),
  });
}
