import { useQuery } from '@tanstack/react-query';
import { apiFetch } from '../lib/api';
import { useAuth } from '../stores/authStore';

// The Chart of Accounts endpoint returns a raw array (no pagination envelope).
export type Account = {
  id: string;
  accountNumber: string;
  name: string;
  description?: string | null;
  accountType: string;
  accountSubtype?: string | null;
  normalBalance: string;
  isActive?: boolean | null;
  isBankAccount?: boolean | null;
  parentId?: string | null;
};

export function useAccounts() {
  const orgId = useAuth((s) => s.user?.organizationId);
  return useQuery({
    queryKey: ['accounts', orgId],
    queryFn: () => apiFetch<Account[]>(`/organizations/${orgId}/accounts`),
    enabled: !!orgId,
  });
}

export const isSpendAccount = (a: Account) =>
  a.accountType === 'EXPENSE' || a.accountSubtype === 'FIXED_ASSET' || a.name === 'Prepaid Expenses';

export const isMoneyAccount = (a: Account) =>
  !!a.isBankAccount ||
  (a.accountType === 'ASSET' && /cash|checking|savings|bank|undeposited/i.test(a.name)) ||
  (a.accountType === 'LIABILITY' && /card|line of credit/i.test(a.name));
