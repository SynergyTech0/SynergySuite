import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiFetch } from '../lib/api';
import { useAuth } from '../stores/authStore';
import type { HomeOffice, OfficeShare, SplitPart } from '../lib/homeOffice';

export type BankTxn = {
  id: string;
  transactionDate: string;
  description?: string | null;
  amount: string | number;
  transactionType: string; // DEBIT | CREDIT
  status: string;
  categoryAccountId?: string | null;
  categoryAccount?: { accountNumber: string; name: string } | null;
  matchedJournalId?: string | null;
  matchMethod?: string | null;
  metadata?: { suggestion?: BankSuggestion; payout?: { gross: number; fees: number }; split?: { parts: SplitPart[]; homeOffice?: OfficeShare } } | null;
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

export type BankGroupLine = { id: string; date: string; description: string; amount: number };
type GroupAccount = { id: string; number: string; name: string };
export type BankGroup = {
  key: string;
  name: string;
  direction: 'CREDIT' | 'DEBIT';
  account: GroupAccount;
  picks: number;
  count: number;
  total: number;
  lines: BankGroupLine[];
  aside: (BankGroupLine & { why: string })[];
};
export type BankGroups = {
  after: number;
  groups: BankGroup[];
  mixed: { key: string; name: string; count: number; total: number; choices: { account: GroupAccount | null; count: number }[] }[];
};

export type LineChoice = { id: string; accountId: string; parts?: SplitPart[]; whole?: boolean };
const choiceBody = ({ accountId, parts, whole }: Omit<LineChoice, 'id'>) => ({
  accountId,
  ...(parts && { parts: parts.map(({ cents, ...p }) => ({ ...p, amount: cents / 100 })) }),
  ...(whole && { whole }),
});

type Skipped = { id: string; reason: string }[];
const CHUNK = 200;
const chunks = <T,>(items: T[]) => Array.from({ length: Math.ceil(items.length / CHUNK) }, (_, i) => items.slice(i * CHUNK, (i + 1) * CHUNK));

export function useBankGroups() {
  const orgId = useAuth((s) => s.user?.organizationId);
  return useQuery({
    queryKey: ['bank-transactions', orgId, 'groups'],
    queryFn: () => apiFetch<BankGroups>(`/organizations/${orgId}/bank-transactions/groups`),
    enabled: !!orgId,
  });
}

export function useHomeOffice() {
  const orgId = useAuth((s) => s.user?.organizationId);
  return useQuery({
    queryKey: ['bank-transactions', orgId, 'home-office'],
    queryFn: () => apiFetch<{ office?: HomeOffice | null }>(`/organizations/${orgId}/bank-transactions/home-office`),
    enabled: !!orgId,
  });
}

export function useHomeOfficeActions() {
  const orgId = useAuth((s) => s.user?.organizationId);
  const qc = useQueryClient();
  const onSuccess = () => qc.invalidateQueries({ queryKey: ['bank-transactions', orgId] });
  const at = `/organizations/${orgId}/bank-transactions/home-office`;
  const save = useMutation({ mutationFn: (office: HomeOffice) => apiFetch(at, { method: 'PUT', body: JSON.stringify(office) }), onSuccess });
  const clear = useMutation({ mutationFn: () => apiFetch(at, { method: 'DELETE' }), onSuccess });
  const addBill = useMutation({
    mutationFn: (bill: { lineId: string; accountId: string }) => apiFetch(`${at}/bills`, { method: 'POST', body: JSON.stringify(bill) }),
    onSuccess,
  });
  return { save, clear, addBill };
}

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
    mutationFn: ({ id, ...choice }: LineChoice) =>
      apiFetch(`/organizations/${orgId}/bank-transactions/${id}/categorize`, {
        method: 'POST',
        body: JSON.stringify(choiceBody(choice)),
      }),
    onSuccess: invalidate,
  });

  const confirm = useMutation({
    mutationFn: async (lines: LineChoice[]) => {
      const total = { added: 0, skipped: [] as Skipped };
      for (const part of chunks(lines)) {
        const done = await apiFetch<{ added: number; skipped: Skipped }>(`/organizations/${orgId}/bank-transactions/confirm`, {
          method: 'POST',
          body: JSON.stringify({ lines: part.map(({ id, ...choice }) => ({ id, ...choiceBody(choice) })) }),
        });
        total.added += done.added;
        total.skipped.push(...done.skipped);
      }
      return total;
    },
    onSettled: invalidate,
  });

  const undo = useMutation({
    mutationFn: async (ids: string[]) => {
      const total = { undone: 0, skipped: [] as Skipped };
      for (const part of chunks(ids)) {
        const done = await apiFetch<{ undone: number; skipped: Skipped }>(`/organizations/${orgId}/bank-transactions/undo`, {
          method: 'POST',
          body: JSON.stringify({ ids: part }),
        });
        total.undone += done.undone;
        total.skipped.push(...done.skipped);
      }
      return total;
    },
    onSettled: invalidate,
  });

  const groupAfter = useMutation({
    mutationFn: (after: number) =>
      apiFetch(`/organizations/${orgId}/bank-transactions/groups/after`, { method: 'PUT', body: JSON.stringify({ after }) }),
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

  return { categorize, confirm, exclude, match, undo, groupAfter };
}
