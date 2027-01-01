import type { PaidBy, PaymentFor } from './form-1099';
import type { LedgerAccount, LedgerEntry } from './ledger';
import type { FilingRecord } from './filing-steps';
import type { ImportedPay } from './pay-import';

export type ProfileKind = 'filer' | 'payee' | 'worker';

export interface StoredProfile {
  kind: ProfileKind;
  subjectId: string;
  data: Record<string, unknown>;
  secret: string | null;
  updatedBy: string;
}

export interface VendorPaymentRow {
  kind: 'bill-payment' | 'vendor-payment' | 'expense' | 'bank-line';
  id: string;
  vendorId: string | null;
  merchant: string;
  date: string;
  cents: number;
  method: string | null;
  fromCardAccount: boolean;
  label: string;
  wages?: boolean;
}

export interface StoredFiling extends FilingRecord {
  id: string;
  form: string;
  year: number;
  quarter: number;
  content: string;
  createdBy: string;
  createdAt: string;
  note: string | null;
}

export interface StoredAnswer {
  topic: string;
  subject: string;
  value: unknown;
  setBy: string;
}

export interface EfileStore {
  organization(org: string): Promise<{ name: string; fiscalYearEnd: number }>;
  vendors(org: string): Promise<{ id: string; name: string }[]>;
  payments(org: string, year: number): Promise<VendorPaymentRow[]>;
  bankLinesInReview(org: string, year: number): Promise<number>;
  accounts(org: string): Promise<LedgerAccount[]>;
  entries(org: string, year: number): Promise<LedgerEntry[]>;
  profiles(org: string, kind: ProfileKind): Promise<StoredProfile[]>;
  saveProfile(org: string, profile: StoredProfile): Promise<void>;
  answers(org: string, topics: string[]): Promise<StoredAnswer[]>;
  saveAnswer(org: string, answer: StoredAnswer): Promise<void>;
  pay(org: string, year: number): Promise<ImportedPay[]>;
  replacePay(org: string, dates: string[], statements: ImportedPay[], by: string): Promise<void>;
  filings(org: string, year: number): Promise<StoredFiling[]>;
  filing(org: string, id: string): Promise<StoredFiling | null>;
  addFiling(org: string, filing: Omit<StoredFiling, 'id' | 'createdAt'>): Promise<StoredFiling>;
  changeFiling(org: string, id: string, from: FilingRecord['state'], next: FilingRecord, note?: string): Promise<boolean>;
}

export interface PaymentLabel {
  paidFor?: PaymentFor;
  paidBy?: PaidBy;
}
