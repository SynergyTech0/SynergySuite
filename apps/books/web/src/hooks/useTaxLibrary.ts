import { useQuery } from '@tanstack/react-query';
import { apiFetch } from '../lib/api';
import { useAuth } from '../stores/authStore';

export type TaxRule = {
  key: string;
  label: string;
  treatment: string;
  proof: string[];
  forms: string[];
  authorities: { cite: string; title?: string; source_url?: string; current_as_of?: string }[];
};
export type TaxLibrary = {
  status: 'ok' | 'old' | 'down' | 'off';
  written?: string | null;
  rules: TaxRule[];
  accounts: Record<string, string[]>;
};

export function useTaxLibrary() {
  const orgId = useAuth((s) => s.user?.organizationId);
  return useQuery({
    queryKey: ['tax-library', orgId],
    queryFn: () => apiFetch<TaxLibrary>(`/organizations/${orgId}/tax-library`),
    enabled: !!orgId,
    staleTime: 5 * 60_000,
    retry: false,
  });
}

export function useProof(wanted: boolean) {
  const orgId = useAuth((s) => s.user?.organizationId);
  return useQuery({
    queryKey: ['tax-library-proof', orgId],
    queryFn: () => apiFetch<{ lines: string[]; journals: string[] }>(`/organizations/${orgId}/tax-library/proof`),
    enabled: !!orgId && wanted,
    retry: false,
  });
}
