import type { Deduction, Hours, PayFrequency, Paycheck } from './calc';
import type { FilingStatus } from './federal';
import type { PayrollAccounts, RunTotals } from './journal';
import type { AccountType } from './nacha';

export interface AchSettings {
  odfiRouting: string;
  odfiName: string;
  originId: string;
  companyId: string;
  companyName: string;
  balanced: boolean;
  offsetRouting: string;
  offsetType: AccountType;
  offsetLast4: string;
}

export interface CompanySettings {
  companyName: string;
  frequency: PayFrequency;
  overtimeMultiplier: number;
  sutaRatePercent: number;
  sutaWageBaseCents: number;
  accounts: PayrollAccounts;
  ach: AchSettings;
}

export interface PaySetup {
  payType: 'salary' | 'hourly';
  annualSalaryCents: number;
  hourlyRateCents: number;
  filingStatus: FilingStatus;
  multipleJobs: boolean;
  dependentsCents: number;
  otherIncomeCents: number;
  deductionsCents: number;
  extraWithholdingCents: number;
  w4Exempt: boolean;
  workState: string;
  stateMethod: 'table' | 'flat';
  stateRatePercent: number;
  stateFilingStatus: FilingStatus | '';
  stateAllowances: number;
  stateExtraWithholdingCents: number;
  stateExempt: boolean;
  paymentMethod: 'direct_deposit' | 'check';
}

export interface PayPerson {
  id: string;
  workerKey: string;
  hrId: string | null;
  email: string;
  name: string;
  title: string;
  department: string;
  startDate: string | null;
  endDate: string | null;
  active: boolean;
  inPayroll: boolean;
  setup: PaySetup | null;
  deductions: (Deduction & { active: boolean })[];
  bankLast4: string;
  bankType: AccountType;
  bankSecret: string | null;
}

export type RunStatus = 'draft' | 'approved' | 'paid' | 'void';

export interface PayRun {
  id: string;
  number: number;
  periodStart: string;
  periodEnd: string;
  payDate: string;
  frequency: PayFrequency;
  offCycle: boolean;
  status: RunStatus;
  totals: RunTotals & { employees: number };
  note: string;
  warnings: string[];
  createdBy: string;
  approvedBy: string | null;
  approvedAt: string | null;
  paidBy: string | null;
  paidAt: string | null;
  journalNumber: string | null;
  journalError: string | null;
}

export interface CheckProfile {
  payType: 'salary' | 'hourly';
  workState: string;
  paymentMethod: 'direct_deposit' | 'check';
  accountLast4: string;
  title: string;
  department: string;
}

export interface PayCheck {
  id: string;
  runId: string;
  personId: string;
  workerKey: string;
  name: string;
  email: string;
  hours: Hours;
  profile: CheckProfile;
  result: Paycheck;
}

export type CheckInRun = PayCheck & { payDate: string; number: number; status: RunStatus };

export interface HrPerson {
  id: string;
  email: string;
  name: string;
  title: string;
  department: string;
  startDate: string | null;
  endDate: string | null;
  active: boolean;
  employmentType: string;
}

export interface HrTimeOff {
  email: string;
  kind: string;
  startDate: string;
  endDate: string;
}

export interface HrFeed {
  people(): Promise<HrPerson[]>;
  timeOff(from: string, to: string): Promise<{ holidays: string[]; timeOff: HrTimeOff[] }>;
}

export interface Ledger {
  post(org: string, entry: { reference: string; date: string; description: string; totals: RunTotals; accounts: PayrollAccounts; label: string }): Promise<string>;
}

export interface PayrollStore {
  change<T>(org: string, work: (store: PayrollStore) => Promise<T>): Promise<T>;
  settings(org: string): Promise<{ settings: CompanySettings | null; offsetSecret: string | null }>;
  saveSettings(org: string, settings: CompanySettings, offsetSecret: string | null, by: string): Promise<void>;
  nextRunNumber(org: string): Promise<number>;
  people(org: string): Promise<PayPerson[]>;
  savePerson(org: string, person: Omit<PayPerson, 'id'> & { id?: string }, by: string): Promise<PayPerson>;
  runs(org: string): Promise<PayRun[]>;
  run(org: string, id: string): Promise<PayRun | null>;
  addRun(org: string, run: Omit<PayRun, 'id'>): Promise<PayRun>;
  updateRun(org: string, id: string, change: Partial<PayRun>): Promise<void>;
  checks(org: string, runId: string): Promise<PayCheck[]>;
  check(org: string, id: string): Promise<PayCheck | null>;
  addChecks(org: string, checks: Omit<PayCheck, 'id'>[]): Promise<void>;
  updateCheck(org: string, id: string, change: Partial<PayCheck>): Promise<void>;
  removeCheck(org: string, id: string): Promise<void>;
  checksInYear(org: string, year: number, statuses: RunStatus[]): Promise<CheckInRun[]>;
  log(org: string, action: 'CREATE' | 'UPDATE' | 'DELETE' | 'APPROVE' | 'POST' | 'VOID' | 'EXPORT', subject: string, id: string, by: string, fields?: string[]): Promise<void>;
}
