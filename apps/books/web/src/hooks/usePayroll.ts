import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiFetch } from '../lib/api';
import { useAuth } from '../stores/authStore';
import type { Address, Figure } from './useEfile';

export type Line = { code: string; label: string; amountCents: number; hours?: number; rateCents?: number };
export type Totals = { grossCents: number; deductionsCents: number; taxesCents: number; netCents: number; employerTaxesCents: number; employerBenefitsCents: number; employees: number };
export type PayRun = {
  id: string;
  number: number;
  periodStart: string;
  periodEnd: string;
  payDate: string;
  offCycle: boolean;
  status: 'draft' | 'approved' | 'paid' | 'void';
  totals: Totals;
  note: string;
  warnings: string[];
  journalNumber: string | null;
  journalError: string | null;
};
export type Hours = { regular: number; overtime: number; pto: number; holiday: number; sick: number; bonusCents: number; salaryFraction?: number };
export type PayCheck = {
  id: string;
  name: string;
  email: string;
  hours: Hours;
  profile: { payType: 'salary' | 'hourly'; paymentMethod: 'direct_deposit' | 'check'; accountLast4: string; title: string; department: string };
  result: { earnings: Line[]; deductions: Line[]; taxes: Line[]; grossCents: number; deductionsCents: number; taxesCents: number; netCents: number; taxYear: number; warnings: string[] };
};
export type RunDetail = { run: PayRun; checks: PayCheck[] };
export type Deduction = { id: string; name: string; kind: string; amountCents: number | null; percent: number | null; matchPercent: number; matchCapPercent: number; annualLimitCents: number };
export type Setup = {
  payType: 'salary' | 'hourly';
  annualSalaryCents: number;
  hourlyRateCents: number;
  filingStatus: string;
  multipleJobs: boolean;
  dependentsCents: number;
  otherIncomeCents: number;
  deductionsCents: number;
  extraWithholdingCents: number;
  w4Exempt: boolean;
  workState: string;
  stateMethod: 'table' | 'flat';
  stateRatePercent: number;
  stateFilingStatus: string;
  stateAllowances: number;
  stateExtraWithholdingCents: number;
  stateExempt: boolean;
  paymentMethod: 'direct_deposit' | 'check';
};
export type PayPerson = { id: string; workerKey: string; name: string; email: string; title: string; active: boolean; inPayroll: boolean; hrId: string | null; setup: Setup | null; deductions: Deduction[]; bankLast4: string; bankType: 'checking' | 'savings' };
export type Ach = { odfiRouting: string; odfiName: string; originId: string; companyId: string; companyName: string; balanced: boolean; offsetRouting: string; offsetType: 'checking' | 'savings'; offsetLast4: string };
export type PayrollSettings = { companyName: string; frequency: string; overtimeMultiplier: number; sutaRatePercent: number; sutaWageBaseCents: number; accounts: Record<string, string>; ach: Ach };
export type Deposit = { runNumber: number; payDate: string; lines: { personId: string; name: string; amountCents: number; accountLast4: string; problem: string }[]; checks: number; totalCents: number; problems: string[] };
export type Stub = {
  companyName: string;
  run: Pick<PayRun, 'number' | 'periodStart' | 'periodEnd' | 'payDate' | 'status'>;
  check: PayCheck;
  ytd: { grossCents: number; netCents: number; taxes: Record<string, number>; deductions: Record<string, number> };
};
export type W2Copy = {
  year: number;
  w2: { boxes: Record<string, Figure>; states: { state: string; wages: Figure; tax: Figure }[] };
  employer: { name: string; address: Address; ein: string; stateIds: Record<string, string> };
  employee: { name: string; address: Address; ssn: string; retirementPlan: boolean };
};

const base = (org?: string) => `/organizations/${org}/payroll`;

export function usePayroll<T>(path: string, enabled = true) {
  const org = useAuth((s) => s.user?.organizationId);
  return useQuery({ queryKey: ['payroll', org, path], queryFn: () => apiFetch<T>(`${base(org)}/${path}`), enabled: !!org && enabled });
}

type Method = 'POST' | 'PUT' | 'PATCH' | 'DELETE';

export function usePayrollAction<R = unknown>() {
  const org = useAuth((s) => s.user?.organizationId);
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ method = 'POST', path, body }: { method?: Method; path: string; body?: unknown }) =>
      apiFetch<R>(`${base(org)}/${path}`, { method, ...(method === 'DELETE' ? {} : { body: JSON.stringify(body ?? {}) }) }),
    onSuccess: () => Promise.all([qc.invalidateQueries({ queryKey: ['payroll', org] }), qc.invalidateQueries({ queryKey: ['efile', org] })]),
  });
}
