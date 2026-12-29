import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiFetch } from '../lib/api';
import { useAuth } from '../stores/authStore';

export type BankTxn = {
  id: string;
  transactionDate: string;
  description?: string | null;
  amount: string | number;
  transactionType: string; // DEBIT | CREDIT
  status: string;
  categoryAccountId?: string | null;
  metadata?: { suggestion?: BankSuggestion; payout?: { gross: number; fees: number } } | null;
};

export type BankSuggestion = {
  by: 'you' | 'vendor' | 'ai' | 'none';
  sure: 'high' | 'medium' | 'low';
  why?: string;
  asked?: boolean;
};

export type MatchSuggestion = {
  journalId: string;
  entryNumber: string;
  date: string;
  reference?: string | null;
  description?: string | null;
};

export function useMatchSuggestions() {
  const orgId = useAuth((s) => s.user?.organizationId);
  return useQuery({
    queryKey: ['bank-transactions', orgId, 'match-suggestions'],
    queryFn: () => apiFetch<Record<string, MatchSuggestion>>(`/organizations/${orgId}/bank-transactions/match-suggestions`),
    enabled: !!orgId,
  });
}

/** Categorize (accept) and exclude actions for bank-feed review rows. */
export function useBankTxnActions() {
  const orgId = useAuth((s) => s.user?.organizationId);
  const qc = useQueryClient();
  const invalidate = () => qc.invalidateQueries({ queryKey: ['bank-transactions', orgId] });

  const categorize = useMutation({
    mutationFn: ({ id, accountId }: { id: string; accountId: string }) =>
      apiFetch(`/organizations/${orgId}/bank-transactions/${id}/categorize`, {
        method: 'POST',
        body: JSON.stringify({ accountId }),
      }),
    onSuccess: invalidate,
  });

  const confirm = useMutation({
    mutationFn: (lines: { id: string; accountId: string }[]) =>
      apiFetch<{ added: number; skipped: { id: string; reason: string }[] }>(`/organizations/${orgId}/bank-transactions/confirm`, {
        method: 'POST',
        body: JSON.stringify({ lines }),
      }),
    onSuccess: invalidate,
  });

  const exclude = useMutation({
    mutationFn: (id: string) =>
      apiFetch(`/organizations/${orgId}/bank-transactions/${id}/exclude`, { method: 'POST' }),
    onSuccess: invalidate,
  });

  const match = useMutation({
    mutationFn: ({ id, journalId }: { id: string; journalId: string }) =>
      apiFetch(`/organizations/${orgId}/bank-transactions/${id}/match`, {
        method: 'POST',
        body: JSON.stringify({ journalEntryId: journalId }),
      }),
    onSuccess: invalidate,
  });

  return { categorize, confirm, exclude, match };
}
