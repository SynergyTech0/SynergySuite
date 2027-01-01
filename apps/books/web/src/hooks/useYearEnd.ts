import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { API_BASE, apiFetch } from '../lib/api';
import { useAuth } from '../stores/authStore';
import type { Filing, FormName } from './useEfile';

export type ReviewAsk =
  | { type: 'account' }
  | { type: 'choice'; options: { value: string; label: string }[] }
  | { type: 'money' }
  | { type: 'percent' }
  | { type: 'text'; label: string }
  | { type: 'parts'; parts: { label: string; cents: number; counts: string; accountId: string | null; items: string[] }[] };

export type ReviewItem = {
  id: string;
  kind: 'bank' | 'receipt' | 'merchant' | 'payee' | 'account-line' | 'answer' | 'proof' | 'check' | 'setup';
  title: string;
  detail?: string;
  cents?: number;
  ruleKeys?: string[];
  suggestion: { label: string; value: unknown; sure: 'high' | 'medium'; why?: string } | null;
  ask?: ReviewAsk;
  link?: { label: string; to: string };
  copy?: { label: string; text: string };
  lines?: { id?: string; label: string; cents: number; note?: string }[];
  seal: string;
};
export type ReviewSection = { key: string; title: string; note: string; items: ReviewItem[] };
export type ReturnRow = {
  form: FormName | 'CD-405';
  quarter: number;
  title: string;
  due: string;
  state: 'waiting' | Filing['state'];
  gaps: string[];
  owedCents: number | null;
  official: boolean;
  note?: string;
};
export type Review = {
  year: number;
  last: { at: string; posted: { id: string; label: string; account: string; cents: number }[]; attached: number; prepared: string[] } | null;
  autoPost: boolean;
  reading: { on: boolean; waiting: number; read: number; failed: number };
  done: { lines: number; of: number; paychecks: number; receipts: number };
  sections: ReviewSection[];
  returns: ReturnRow[];
};
export type Accepted = { id: string; seal?: string; value?: unknown };

export function useYearEnd(year: number) {
  const org = useAuth((s) => s.user?.organizationId);
  return useQuery({ queryKey: ['year-end', org, year], queryFn: () => apiFetch<Review>(`/organizations/${org}/year-end/${year}`), enabled: !!org });
}

export function useYearEndActions(year: number) {
  const org = useAuth((s) => s.user?.organizationId);
  const qc = useQueryClient();
  const base = `/organizations/${org}/year-end`;
  const onSuccess = () => qc.invalidateQueries();
  return {
    accept: useMutation({
      mutationFn: (items: Accepted[]) => apiFetch<{ accepted: number; skipped: { id: string; reason: string }[] }>(`${base}/${year}/accept`, { method: 'POST', body: JSON.stringify({ items }) }),
      onSuccess,
    }),
    run: useMutation({ mutationFn: () => apiFetch<Review['last']>(`${base}/${year}/run`, { method: 'POST', body: '{}' }), onSuccess }),
    autoPost: useMutation({ mutationFn: (on: boolean) => apiFetch(`${base}/auto-post`, { method: 'PUT', body: JSON.stringify({ on }) }), onSuccess }),
    undo: useMutation({
      mutationFn: (ids: string[]) => apiFetch<{ undone: number; skipped: { id: string; reason: string }[] }>(`/organizations/${org}/bank-transactions/undo`, { method: 'POST', body: JSON.stringify({ ids }) }),
      onSuccess,
    }),
    officialUrl: (form: string, quarter: number) => `${API_BASE}/organizations/${org}/efile/${year}/official/${form}?quarter=${quarter}`,
  };
}
