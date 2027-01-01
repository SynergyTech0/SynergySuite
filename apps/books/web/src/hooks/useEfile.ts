import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiFetch } from '../lib/api';
import { useAuth } from '../stores/authStore';

export type Source = { kind: string; id: string; cents: number; label?: string };
export type Figure = { cents: number | null; sources: Source[]; missing: string[] };
export type Lines = Record<string, Figure>;
export type FormName = '1099-NEC' | '1099-MISC' | 'W-2' | '941' | '944' | '940' | 'NC-3' | '1120';
export type Address = { line1: string; line2?: string; city: string; state: string; zip: string };

export type Filer = {
  name: string;
  address: Address;
  contactName: string;
  contactPhone: string;
  contactEmail: string;
  bsoUserId?: string;
  closedThisYear?: boolean;
  ein: string | null;
  ncWithholdingAccount: string | null;
  stateIds?: Record<string, string>;
};

export type PayeeDetails = {
  vendorId: string;
  name: string;
  kind: string;
  foreign: boolean | null;
  workedInUs?: boolean | null;
  w8OnFile?: boolean;
  usualFor?: string;
  usualBy?: string;
  tinType?: 'EIN' | 'SSN';
  businessName?: string;
  firstName?: string;
  lastName?: string;
  address?: Address;
  tin?: string;
};

export type Payee = {
  vendorId: string;
  name: string;
  result: 'form-needed' | 'no-form' | 'needs-answer';
  forms: { form: string; boxes: Lines }[];
  questions: string[];
  blockers: string[];
  reasons: string[];
  leftOut: { source: Source; why: string }[];
};

export type Untied = { merchant: string; cents: number; notByCard: number; payments: Source[]; answer: 'not-reportable' | null };
export type EmployeePay = { name: string; cents: number; payments: Source[] };
export type Report1099 = { payees: Payee[]; untied: Untied[]; employees: EmployeePay[]; bankLinesInReview: number; gaps: string[]; dueDate: { nec: string; misc: string } };

export type Worker = {
  employeeId: string;
  name: string;
  details: { firstName: string; middleName?: string; lastName: string; address: Address; retirementPlan: boolean } | null;
  ssn: string | null;
};
export type W2 = { employeeId: string; boxes: Lines; states: { state: string; wages: Figure; tax: Figure }[]; problems: string[] };
export type PayrollForm = { dueDate: string; lines: Lines; problems: string[]; schedule?: string };
export type Nc3 = PayrollForm & { months: Figure[] };
export type Return1120 = {
  federal: { dueDate: string; lines: Lines; reconciliation: Lines; balanceSheet: Record<string, { opening: Figure; closing: Figure }>; problems: string[]; unmapped: { accountId: string }[] };
  northCarolina: { dueDate: string; incomeTax: Figure; franchiseTax: Figure; total: Figure };
};
export type AccountLine = { id: string; number: string; name: string; type: string; line: string | null };

export type Filing = {
  id: string;
  form: FormName;
  year: number;
  quarter: number;
  system: 'test' | 'production';
  state: 'draft' | 'ready' | 'approved' | 'sent' | 'accepted' | 'rejected';
  contentHash: string;
  gaps: string[];
  approval: { name: string; at: string } | null;
  receipt: string | null;
  note: string | null;
  createdAt: string;
};
export type FilingDetail = Filing & { figures: unknown; files: string[] };

const base = (org?: string) => `/organizations/${org}/efile`;

export function useEfile<T>(path: string, enabled = true) {
  const org = useAuth((s) => s.user?.organizationId);
  return useQuery({ queryKey: ['efile', org, path], queryFn: () => apiFetch<T>(`${base(org)}/${path}`), enabled: !!org && enabled });
}

export function useEfileAction<R = unknown>(method: 'PUT' | 'POST' = 'PUT') {
  const org = useAuth((s) => s.user?.organizationId);
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ path, body }: { path: string; body?: unknown }) => apiFetch<R>(`${base(org)}/${path}`, { method, body: JSON.stringify(body ?? {}) }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['efile', org] }),
  });
}

export function useApprovedFiles() {
  const org = useAuth((s) => s.user?.organizationId);
  return useMutation({
    mutationFn: async (id: string) => {
      const files = await apiFetch<{ name: string; text: string }[]>(`${base(org)}/filings/${id}/files`);
      for (const f of files) {
        const url = URL.createObjectURL(new Blob([f.text], { type: 'text/plain' }));
        const a = document.createElement('a');
        a.href = url;
        a.download = f.name;
        a.click();
        URL.revokeObjectURL(url);
      }
      return files.length;
    },
  });
}
