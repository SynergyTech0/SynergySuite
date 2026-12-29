import { known, type Figure, type Source } from './figure';
import type { YearRules } from './rules';

export type PayeeKind = 'individual' | 'partnership' | 'corporation' | 'tax-exempt' | 'unknown';

export type PaymentFor =
  | 'services'
  | 'legal-fees'
  | 'legal-settlement'
  | 'medical'
  | 'rent'
  | 'royalties'
  | 'other-income'
  | 'goods'
  | 'reimbursement'
  | 'unknown';

export type PaidBy = 'check' | 'ach' | 'wire' | 'cash' | 'card' | 'payment-app' | 'payment-app-personal' | 'unknown';

export interface PayeePayment {
  source: Source;
  date: string;
  paidBy: PaidBy;
  paidFor: PaymentFor;
}

export interface Payee {
  vendorId: string;
  name: string;
  kind: PayeeKind;
  foreign: boolean | null;
  workedInUs: boolean | null;
  w8OnFile: boolean;
  hasTin: boolean;
  hasAddress: boolean;
  payments: PayeePayment[];
  withheld: Source[];
}

export type BoxCode = 'NEC-1a' | 'NEC-4' | 'MISC-1' | 'MISC-2' | 'MISC-3' | 'MISC-4' | 'MISC-6' | 'MISC-10';

export interface PayeeDecision {
  vendorId: string;
  name: string;
  result: 'form-needed' | 'no-form' | 'needs-answer';
  forms: { form: '1099-NEC' | '1099-MISC'; boxes: Partial<Record<BoxCode, Figure>> }[];
  questions: string[];
  blockers: string[];
  reasons: string[];
  leftOut: { source: Source; why: string }[];
}

const BOX_FOR: Partial<Record<PaymentFor, BoxCode>> = {
  services: 'NEC-1a',
  'legal-fees': 'NEC-1a',
  'legal-settlement': 'MISC-10',
  medical: 'MISC-6',
  rent: 'MISC-1',
  royalties: 'MISC-2',
  'other-income': 'MISC-3',
};

const CORPORATION_STILL_REPORTED = new Set<PaymentFor>(['legal-fees', 'legal-settlement', 'medical']);

const WORK = new Set<PaymentFor>(['services', 'legal-fees', 'medical', 'unknown']);

const total = (sources: Source[]): number => sources.reduce((sum, s) => sum + s.cents, 0);

function minimumFor(box: BoxCode, rules: YearRules): number {
  if (box === 'MISC-10') return rules.attorneyProceedsMinimum;
  if (box === 'MISC-2') return rules.royaltiesMinimum;
  return rules.nonemployeeMinimum;
}

function decideForeign(payee: Payee, inYear: PayeePayment[], decision: PayeeDecision): PayeeDecision {
  const pay = inYear.filter((p) => p.paidFor !== 'goods' && p.paidFor !== 'reimbursement');
  if (!pay.length) return { ...decision, reasons: ['Nothing reportable was paid in the year.'] };
  const questions: string[] = [];
  if (pay.some((p) => p.paidFor === 'unknown')) questions.push(`What were the unlabeled payments to ${payee.name} for?`);
  if (pay.some((p) => !WORK.has(p.paidFor))) questions.push(`${payee.name} is outside the U.S. and was paid for more than work. Ask an accountant about Form 1042-S.`);
  if (payee.workedInUs === null) questions.push(`Did ${payee.name} do any of the work in the U.S.?`);
  else if (payee.workedInUs) questions.push(`${payee.name} did work in the U.S. That can mean withholding tax and Form 1042-S, which Books does not prepare. Ask an accountant.`);
  if (!payee.w8OnFile) questions.push(`Get a signed Form W-8BEN from ${payee.name} and keep it on file. A company signs the W-8BEN-E.`);
  return {
    ...decision,
    result: questions.length ? 'needs-answer' : 'no-form',
    questions,
    reasons: questions.length ? [] : ['Worked outside the U.S., with a W-8BEN on file.'],
  };
}

export function decide1099(payee: Payee, rules: YearRules): PayeeDecision {
  const decision: PayeeDecision = {
    vendorId: payee.vendorId,
    name: payee.name,
    result: 'no-form',
    forms: [],
    questions: [],
    blockers: [],
    reasons: [],
    leftOut: [],
  };
  const inYear = payee.payments.filter((p) => p.date.startsWith(`${rules.year}-`));
  if (payee.foreign) return decideForeign(payee, inYear, decision);
  const buckets = new Map<BoxCode, PayeePayment[]>();
  const unclear: PayeePayment[] = [];

  for (const p of inYear) {
    if (p.paidBy === 'card' || p.paidBy === 'payment-app') {
      decision.leftOut.push({ source: p.source, why: p.paidBy === 'card' ? 'Paid by card, which the card company reports.' : 'Sent through a payment app as goods or services, which the app reports.' });
    } else if (p.paidFor === 'goods' || p.paidFor === 'reimbursement') {
      decision.leftOut.push({ source: p.source, why: p.paidFor === 'goods' ? 'Paid for goods.' : 'Repaid an expense.' });
    } else if (p.paidFor === 'unknown' || p.paidBy === 'unknown') {
      unclear.push(p);
    } else {
      const box = BOX_FOR[p.paidFor] as BoxCode;
      buckets.set(box, [...(buckets.get(box) ?? []), p]);
    }
  }

  const withheld = total(payee.withheld);
  const exemptCorporation = payee.kind === 'corporation' || payee.kind === 'tax-exempt';
  const candidate = new Map<BoxCode, PayeePayment[]>();

  for (const [box, payments] of buckets) {
    const counted = exemptCorporation ? payments.filter((p) => CORPORATION_STILL_REPORTED.has(p.paidFor) && payee.kind === 'corporation') : payments;
    for (const p of payments) {
      if (!counted.includes(p)) {
        decision.leftOut.push({ source: p.source, why: payee.kind === 'corporation' ? 'Paid to a corporation.' : 'Paid to a tax-exempt organization.' });
      }
    }
    if (counted.length) candidate.set(box, counted);
  }

  const unclearCents = total(unclear.map((p) => p.source));
  const clearCents = total([...candidate.values()].flat().map((p) => p.source));
  if (unclear.length && (withheld > 0 || clearCents + unclearCents >= rules.attorneyProceedsMinimum)) {
    if (unclear.some((p) => p.paidFor === 'unknown')) decision.questions.push(`What were the unlabeled payments to ${payee.name} for?`);
    if (unclear.some((p) => p.paidBy === 'unknown')) decision.questions.push(`How was ${payee.name} paid (check, bank transfer, card)?`);
  }

  const due = [...candidate].filter(([box, payments]) => withheld > 0 || total(payments.map((p) => p.source)) >= minimumFor(box, rules));
  for (const [box, payments] of candidate) {
    if (!due.some(([b]) => b === box)) decision.reasons.push(`${box}: ${total(payments.map((p) => p.source)) / 100} is under the ${minimumFor(box, rules) / 100} minimum.`);
  }

  if (due.length) {
    const onlyIfNotCorporation = due.some(([, payments]) => payments.some((p) => !CORPORATION_STILL_REPORTED.has(p.paidFor)));
    if (payee.kind === 'unknown' && onlyIfNotCorporation) decision.questions.push(`Is ${payee.name} a person, a partnership or a corporation? Their W-9 says.`);
    if (payee.foreign === null) decision.questions.push(`Is ${payee.name} a U.S. person or business?`);
    if (!payee.hasTin) decision.blockers.push(`${payee.name} has no tax number on file. Ask for a W-9.`);
    if (!payee.hasAddress) decision.blockers.push(`${payee.name} has no address on file.`);

    for (const form of ['1099-NEC', '1099-MISC'] as const) {
      const prefix = form.slice(5);
      const boxes: Partial<Record<BoxCode, Figure>> = {};
      for (const [box, payments] of due) {
        if (box.startsWith(prefix)) boxes[box] = known(total(payments.map((p) => p.source)), payments.map((p) => p.source));
      }
      if (Object.keys(boxes).length) decision.forms.push({ form, boxes });
    }
    if (withheld > 0) {
      const first = decision.forms[0];
      if (decision.forms.length > 1) decision.questions.push(`Which payments to ${payee.name} was federal tax withheld from?`);
      else first.boxes[first.form === '1099-NEC' ? 'NEC-4' : 'MISC-4'] = known(withheld, payee.withheld);
    }
  }

  decision.result = decision.questions.length ? 'needs-answer' : decision.forms.length ? 'form-needed' : 'no-form';
  if (decision.result === 'no-form' && !decision.reasons.length) decision.reasons.push('Nothing reportable was paid in the year.');
  return decision;
}
