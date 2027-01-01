import { known, missing, type Figure, type Source } from './figure';
import { decide1099, type BoxCode, type PaidBy, type Payee, type PayeeDecision, type PayeeKind, type PaymentFor } from './form-1099';
import { buildForm1120, estimateNorthCarolina, BALANCE_LINES, DEDUCTION_LINES, INCOME_LINES, SPECIAL_LINES, type Form1120, type NorthCarolinaEstimate, type ReturnLine } from './form-1120';
import { buildForm940, type Form940, type StateUnemployment } from './form-940';
import { buildForm941, type Form941 } from './form-941';
import { buildForm944, type Form944 } from './form-944';
import { checkEfw2, writeEfw2, type Efw2Employee, type Efw2Employer } from './efw2';
import { approve, assertCanSend, contentHash, FilingError, markAnswered, markSent, prepare, type FilingRecord, type FilingSystem } from './filing-steps';
import { fillIrisTemplate, type FilingParty, type PostalAddress } from './iris-csv';
import { ledgerActivity } from './ledger';
import { buildNc3, type Nc3Figures } from './nc3';
import { fillOfficialForm, OFFICIAL_FORMS, type OfficialFormInput, type OfficialFormName } from './official-forms';
import { readPayFile, type ImportedPay, type PayColumn, type PayImport } from './pay-import';
import { rulesFor } from './rules';
import type { EfileStore, PaymentLabel, ProfileKind, StoredFiling, StoredProfile, VendorPaymentRow } from './store';
import { checkEin, checkTin, digitsOf, maskTin, type TinType } from './tax-id';
import { buildW2s, type W2 } from './w2';

export interface Person {
  userId: string;
  name: string;
  role: string;
}

export interface SecretBox {
  seal(plain: string): string;
  open(sealed: string): string;
}

export type FormName = '1099-NEC' | '1099-MISC' | 'W-2' | '941' | '944' | '940' | 'NC-3' | '1120';

export interface FilerInput {
  name: string;
  address: PostalAddress;
  contactName: string;
  contactPhone: string;
  contactEmail: string;
  bsoUserId?: string;
  closedThisYear?: boolean;
  ein?: string;
  ncWithholdingAccount?: string;
  stateIds?: Record<string, string>;
}

export interface PayeeInput {
  kind: PayeeKind;
  foreign: boolean | null;
  workedInUs?: boolean | null;
  w8OnFile?: boolean;
  usualFor?: PaymentFor;
  usualBy?: PaidBy;
  tinType?: TinType;
  businessName?: string;
  firstName?: string;
  middleName?: string;
  lastName?: string;
  address?: PostalAddress;
  tin?: string;
}

export interface WorkerInput {
  firstName: string;
  middleName?: string;
  lastName: string;
  address: PostalAddress;
  retirementPlan: boolean;
  ssn?: string;
}

export interface W2Copy {
  year: number;
  w2: W2;
  employer: { name: string; address: PostalAddress; ein: string; stateIds: Record<string, string> };
  employee: { name: string; address: PostalAddress; ssn: string; retirementPlan: boolean };
}

interface Secrets {
  tin?: string;
  ncWithholdingAccount?: string;
  stateIds?: Record<string, string>;
}

interface FilingContent {
  form: FormName;
  year: number;
  quarter: number;
  figures: unknown;
  files: { name: string; text: string }[];
}

const FORMS: FormName[] = ['1099-NEC', '1099-MISC', 'W-2', '941', '944', '940', 'NC-3', '1120'];
const PAID_FOR: PaymentFor[] = ['services', 'legal-fees', 'legal-settlement', 'medical', 'rent', 'royalties', 'other-income', 'goods', 'reimbursement', 'unknown'];
const PAID_BY: PaidBy[] = ['check', 'ach', 'wire', 'cash', 'card', 'payment-app', 'payment-app-personal', 'unknown'];
const RETURN_LINES = new Set<string>([...INCOME_LINES, ...DEDUCTION_LINES, ...BALANCE_LINES, ...SPECIAL_LINES]);

const METHODS: [RegExp, PaidBy][] = [
  [/card|amex|visa|mastercard/i, 'card'],
  [/paypal|venmo|cash ?app|stripe|payment.?app/i, 'payment-app'],
  [/wire/i, 'wire'],
  [/ach|direct.?deposit|bank.?transfer|eft|zelle/i, 'ach'],
  [/che(ck|que)/i, 'check'],
  [/^cash$/i, 'cash'],
];

const BANK_METHODS: [RegExp, PaidBy][] = [
  [/\b(checkcard|debit card|card purchase|pos purchase|purchase)\b/i, 'card'],
  [/\b(paypal|venmo|cash app|stripe)\b/i, 'payment-app'],
  [/\bwire\b/i, 'wire'],
  [/\b(zelle|ach|direct dep)\b|\bdes:/i, 'ach'],
  [/^check\b/i, 'check'],
];

const howPaid = (row: VendorPaymentRow): PaidBy | undefined =>
  row.fromCardAccount ? 'card' : (row.kind === 'bank-line' ? BANK_METHODS : METHODS).find(([pattern]) => pattern.test(row.method ?? ''))?.[1];

export interface UntiedMerchant {
  merchant: string;
  cents: number;
  notByCard: number;
  payments: Source[];
  answer: 'not-reportable' | null;
}

export interface EmployeePay {
  name: string;
  cents: number;
  payments: Source[];
}

export interface Report1099 {
  year: number;
  dueDate: { nec: string; misc: string };
  payees: PayeeDecision[];
  untied: UntiedMerchant[];
  employees: EmployeePay[];
  bankLinesInReview: number;
  gaps: string[];
}

type AnswerCheck = (value: unknown) => string | null;
const cents: AnswerCheck = (v) => (Number.isSafeInteger(v) ? null : 'Enter an amount.');
const positive: AnswerCheck = (v) => (Number.isSafeInteger(v) && (v as number) >= 0 ? null : 'Enter an amount of zero or more.');
const payments: AnswerCheck = (v) =>
  Array.isArray(v) && v.every((d) => d && /^\d{4}-\d{2}-\d{2}$/.test(d.date) && Number.isSafeInteger(d.cents) && d.cents > 0 && typeof d.confirmation === 'string' && d.confirmation.trim())
    ? null
    : 'Each payment needs a date, an amount and its confirmation number.';

const ANSWERS: Record<string, Record<string, AnswerCheck>> = {
  '941': { deposits: payments, lookbackTax: positive, priorQuarterTax: positive, activeOnThe12th: positive },
  '944': { deposits: payments, lookbackTax: positive, toldToFile: (v) => (typeof v === 'boolean' ? null : 'Pick one of the choices.') },
  '940': {
    deposits: payments,
    exempt: positive,
    stateUnemployment: (v) => (['paid-in-full-on-time', 'late-or-partly-excluded', 'all-excluded', 'unknown'].includes(v as string) ? null : 'Pick one of the choices.'),
  },
  'NC-3': { reported: positive, on1099s: positive },
  '1120': {
    taxDepreciation: positive,
    lossCarryforward: positive,
    specialDeductions: positive,
    creditsAndOtherTaxes: cents,
    payments,
    capitalTransactionsReviewed: (v) => (typeof v === 'boolean' ? null : 'Answer yes or no.'),
    ncAdjustments: cents,
    ncShare: (v) => (typeof v === 'number' && v >= 0 && v <= 1 ? null : 'Enter a share from 0 to 1.'),
    ncNetWorth: cents,
  },
};

const today = (): string => new Date().toISOString().slice(0, 10);

export class Filings {
  constructor(
    private readonly store: EfileStore,
    private readonly box: SecretBox,
    private readonly settings: { productionEnabled: boolean } = { productionEnabled: false },
  ) {}

  private secrets(profile?: StoredProfile): Secrets {
    return profile?.secret ? (JSON.parse(this.box.open(profile.secret)) as Secrets) : {};
  }

  private async saveSecretProfile(org: string, kind: ProfileKind, subjectId: string, data: object, changed: Secrets, by: Person): Promise<void> {
    const before = (await this.store.profiles(org, kind)).find((p) => p.subjectId === subjectId);
    const next = { ...this.secrets(before), ...Object.fromEntries(Object.entries(changed).filter(([, v]) => v)) };
    await this.store.saveProfile(org, { kind, subjectId, data: data as Record<string, unknown>, secret: Object.keys(next).length ? this.box.seal(JSON.stringify(next)) : null, updatedBy: by.userId });
  }

  async saveFiler(org: string, input: FilerInput, by: Person): Promise<void> {
    const { ein, ncWithholdingAccount, stateIds, ...data } = input;
    if (ein) this.refuse(checkEin(ein));
    if (ncWithholdingAccount && !/^\d{9}$/.test(digitsOf(ncWithholdingAccount))) this.refuse('The NC withholding account number has 9 digits.');
    for (const [state, id] of Object.entries(stateIds ?? {})) {
      if (!/^[A-Z]{2}$/.test(state) || state === 'NC') this.refuse('Use the two-letter state for each state tax ID.');
      if (typeof id !== 'string' || !/^[A-Za-z0-9 -]{4,20}$/.test(id)) this.refuse(`Check the ${state} tax ID.`);
    }
    const [before] = await this.store.profiles(org, 'filer');
    const ids = stateIds && { ...this.secrets(before).stateIds, ...stateIds };
    await this.saveSecretProfile(org, 'filer', 'self', data, { tin: ein && digitsOf(ein), ncWithholdingAccount: ncWithholdingAccount && digitsOf(ncWithholdingAccount), stateIds: ids }, by);
  }

  async filer(org: string): Promise<(Omit<FilerInput, 'ein' | 'ncWithholdingAccount' | 'stateIds'> & { ein: string | null; ncWithholdingAccount: string | null; stateIds: Record<string, string> }) | null> {
    const [profile] = await this.store.profiles(org, 'filer');
    if (!profile) return null;
    const s = this.secrets(profile);
    return { ...(profile.data as unknown as FilerInput), ein: s.tin ? maskTin(s.tin) : null, ncWithholdingAccount: s.ncWithholdingAccount ? maskTin(s.ncWithholdingAccount) : null, stateIds: Object.fromEntries(Object.entries(s.stateIds ?? {}).map(([k, v]) => [k, maskTin(v)])) };
  }

  async savePayee(org: string, vendorId: string, input: PayeeInput, by: Person): Promise<void> {
    if (!(await this.store.vendors(org)).some((v) => v.id === vendorId)) this.refuse('That vendor is not in Books.');
    const { tin, ...data } = input;
    if (tin) {
      if (!input.tinType) this.refuse('Say whether the tax number is an EIN or a Social Security number.');
      this.refuse(checkTin(tin, input.tinType as TinType));
    }
    await this.saveSecretProfile(org, 'payee', vendorId, data, { tin: tin && digitsOf(tin) }, by);
  }

  async payees(org: string): Promise<(PayeeInput & { vendorId: string; name: string })[]> {
    const [vendors, profiles] = await Promise.all([this.store.vendors(org), this.store.profiles(org, 'payee')]);
    return vendors.map((v) => {
      const p = profiles.find((x) => x.subjectId === v.id);
      const tin = this.secrets(p).tin;
      return { kind: 'unknown', foreign: null, ...(p?.data as Partial<PayeeInput> | undefined), vendorId: v.id, name: v.name, tin: tin ? maskTin(tin) : undefined };
    });
  }

  async saveWorker(org: string, employeeId: string, input: WorkerInput, by: Person): Promise<void> {
    const { ssn, ...data } = input;
    if (ssn) this.refuse(checkTin(ssn, 'SSN'));
    await this.saveSecretProfile(org, 'worker', employeeId, data, { tin: ssn && digitsOf(ssn) }, by);
  }

  async workers(org: string, year: number): Promise<{ employeeId: string; name: string; details: Omit<WorkerInput, 'ssn'> | null; ssn: string | null }[]> {
    const [pay, profiles] = await Promise.all([this.store.pay(org, year), this.store.profiles(org, 'worker')]);
    return [...new Map(pay.map((p) => [p.employeeId, p.employeeName]))].map(([employeeId, name]) => {
      const profile = profiles.find((p) => p.subjectId === employeeId);
      const tin = this.secrets(profile).tin;
      return { employeeId, name, details: (profile?.data as unknown as WorkerInput) ?? null, ssn: tin ? maskTin(tin) : null };
    });
  }

  async worker(org: string, employeeId: string): Promise<{ details: Omit<WorkerInput, 'ssn'> | null; ssn: string | null }> {
    const profile = (await this.store.profiles(org, 'worker')).find((p) => p.subjectId === employeeId);
    const tin = this.secrets(profile).tin;
    return { details: (profile?.data as unknown as WorkerInput) ?? null, ssn: tin ? maskTin(tin) : null };
  }

  async w2Copy(org: string, year: number, employeeId: string): Promise<W2Copy | null> {
    const approved = (await this.store.filings(org, year)).find((f) => f.form === 'W-2' && f.system === 'production' && ['approved', 'sent', 'accepted'].includes(f.state));
    if (!approved) return null;
    const { figures } = JSON.parse(this.box.open(approved.content)) as FilingContent;
    const w2 = (figures as W2[]).find((w) => w.employeeId === employeeId);
    const [filer, { details, ssn }] = await Promise.all([this.filer(org), this.worker(org, employeeId)]);
    if (!w2 || !filer || !details) return null;
    const [employer] = await this.store.profiles(org, 'filer');
    const { tin, ncWithholdingAccount, stateIds } = this.secrets(employer);
    const { firstName, middleName, lastName, address, retirementPlan } = details;
    return {
      year,
      w2,
      employer: { name: filer.name, address: filer.address, ein: tin ? `${tin.slice(0, 2)}-${tin.slice(2)}` : '', stateIds: { ...stateIds, ...(ncWithholdingAccount ? { NC: ncWithholdingAccount } : {}) } },
      employee: { name: [firstName, middleName, lastName].filter(Boolean).join(' '), address, ssn: ssn ?? '', retirementPlan },
    };
  }

  async labelPayment(org: string, kind: VendorPaymentRow['kind'], id: string, label: PaymentLabel, by: Person): Promise<void> {
    if (label.paidFor && !PAID_FOR.includes(label.paidFor)) this.refuse('Pick what the payment was for.');
    if (label.paidBy && !PAID_BY.includes(label.paidBy)) this.refuse('Pick how the payment was made.');
    await this.store.saveAnswer(org, { topic: 'payment', subject: `${kind}:${id}`, value: { paidFor: label.paidFor, paidBy: label.paidBy }, setBy: by.userId });
  }

  async tieMerchant(org: string, merchant: string, vendorId: string | null, by: Person): Promise<void> {
    if (vendorId && !(await this.store.vendors(org)).some((v) => v.id === vendorId)) this.refuse('That vendor is not in Books.');
    await this.store.saveAnswer(org, { topic: 'merchant', subject: merchant, value: { vendorId }, setBy: by.userId });
  }

  async mapAccount(org: string, accountId: string, line: string | null, by: Person): Promise<void> {
    if (line !== null && !RETURN_LINES.has(line)) this.refuse('That is not a line on the return.');
    const account = (await this.store.accounts(org)).find((a) => a.id === accountId);
    if (!account) this.refuse('That account is not in Books.');
    const balance = (BALANCE_LINES as readonly string[]).includes(line ?? '');
    const income = account?.type === 'REVENUE' || account?.type === 'EXPENSE';
    if (line !== null && balance === income) this.refuse(income ? 'Pick an income or deduction line for this account.' : 'Pick a balance sheet line for this account.');
    await this.store.saveAnswer(org, { topic: 'account-line', subject: accountId, value: line, setBy: by.userId });
  }

  async accountLines(org: string): Promise<{ id: string; number: string; name: string; type: string; line: string | null }[]> {
    const [accounts, lines] = await Promise.all([this.store.accounts(org), this.answered(org, 'account-line')]);
    return accounts.map((a) => ({ ...a, line: (lines.get(a.id) as string | undefined) ?? null }));
  }

  async answersFor(org: string, form: string, year: number, quarter: number): Promise<Record<string, unknown>> {
    if (!ANSWERS[form]) this.refuse('Books does not ask questions about that form.');
    return Object.fromEntries(await this.answered(org, this.topic(form, year, quarter)));
  }

  async saveAnswer(org: string, form: '941' | '944' | '940' | 'NC-3' | '1120', year: number, quarter: number, key: string, value: unknown, by: Person): Promise<void> {
    rulesFor(year);
    const check = ANSWERS[form]?.[key];
    if (!check) this.refuse('Books does not ask that question.');
    if (form === '941' && ![1, 2, 3, 4].includes(quarter)) this.refuse('Pick a quarter.');
    this.refuse((check as AnswerCheck)(value));
    await this.store.saveAnswer(org, { topic: this.topic(form, year, quarter), subject: key, value, setBy: by.userId });
  }

  async saveTemplate(org: string, form: '1099-NEC' | '1099-MISC', year: number, text: string, by: Person): Promise<void> {
    rulesFor(year);
    if (form !== '1099-NEC' && form !== '1099-MISC') this.refuse('Pick 1099-NEC or 1099-MISC.');
    if (!/recipient/i.test(text) || text.length > 100_000) this.refuse('This does not look like an IRS 1099 template.');
    await this.store.saveAnswer(org, { topic: `template:${year}`, subject: form, value: text, setBy: by.userId });
  }

  async importPay(org: string, text: string, columns: Partial<Record<PayColumn, string>>, by: Person): Promise<PayImport> {
    const result = readPayFile(text, columns);
    if (!result.problems.length) await this.store.replacePay(org, [...new Set(result.statements.map((s) => s.payDate))], result.statements, by.userId);
    return result;
  }

  private topic(form: string, year: number, quarter: number): string {
    return form === '941' ? `941:${year}-Q${quarter}` : `${form}:${year}`;
  }

  private async answered(org: string, topic: string): Promise<Map<string, unknown>> {
    return new Map((await this.store.answers(org, [topic])).map((a) => [a.subject, a.value]));
  }

  async report1099(org: string, year: number): Promise<Report1099> {
    const rules = rulesFor(year);
    const [payees, all, labels, merchants, bankLinesInReview] = await Promise.all([
      this.payees(org),
      this.store.payments(org, year),
      this.answered(org, 'payment'),
      this.answered(org, 'merchant'),
      this.store.bankLinesInReview(org, year),
    ]);
    const tied = (r: VendorPaymentRow): string | null => r.vendorId ?? (merchants.get(r.merchant) as { vendorId: string | null } | undefined)?.vendorId ?? null;
    const isPay = (r: VendorPaymentRow): boolean => !!r.wages && !r.vendorId;
    const rows = all.filter((r) => !isPay(r)).map((r) => ({ ...r, vendorId: tied(r) }));
    const source = (r: VendorPaymentRow): Source => ({ kind: r.kind, id: r.id, cents: r.cents, label: `${r.date} ${r.label}`.trim() });
    const total = (list: VendorPaymentRow[]): number => list.reduce((t, r) => t + r.cents, 0);
    const pay = all.filter(isPay);
    const employees = [...new Set(pay.map((r) => r.merchant))]
      .map((name): EmployeePay => {
        const mine = pay.filter((r) => r.merchant === name);
        return { name, cents: total(mine), payments: mine.map(source) };
      })
      .sort((a, b) => a.name.localeCompare(b.name));
    const untied: UntiedMerchant[] = [...new Set(rows.filter((r) => !r.vendorId).map((r) => r.merchant))]
      .map((merchant): UntiedMerchant => {
        const mine = rows.filter((r) => !r.vendorId && r.merchant === merchant);
        return {
          merchant,
          cents: total(mine),
          notByCard: total(mine.filter((r) => howPaid(r) !== 'card')),
          payments: mine.map(source),
          answer: merchants.has(merchant) ? 'not-reportable' : null,
        };
      })
      .sort((a, b) => b.notByCard - a.notByCard);
    const decisions = payees
      .map((p): Payee => {
        const mine = rows.filter((r) => r.vendorId === p.vendorId);
        return {
          vendorId: p.vendorId,
          name: p.name,
          kind: p.kind,
          foreign: p.foreign,
          workedInUs: p.workedInUs ?? null,
          w8OnFile: p.w8OnFile === true,
          hasTin: !!p.tin,
          hasAddress: !!p.address?.line1,
          withheld: [],
          payments: mine.map((r) => {
            const label = (labels.get(`${r.kind}:${r.id}`) ?? {}) as PaymentLabel;
            const seen = howPaid(r);
            const personal = seen === 'payment-app' && p.usualBy === 'payment-app-personal';
            return {
              source: source(r),
              date: r.date,
              paidBy: label.paidBy ?? (personal ? undefined : seen) ?? p.usualBy ?? 'unknown',
              paidFor: label.paidFor ?? p.usualFor ?? 'unknown',
            };
          }),
        };
      })
      .filter((p) => p.payments.length)
      .map((p) => decide1099(p, rules));
    const open = untied.filter((u) => !u.answer && u.notByCard >= rules.attorneyProceedsMinimum);
    const gaps = [
      ...open.map((u) => `Was ${u.merchant} a contractor, landlord or lawyer? Pick the vendor or say no.`),
      ...(bankLinesInReview ? [`${bankLinesInReview} bank ${bankLinesInReview === 1 ? 'payment is' : 'payments are'} still waiting in bank review for ${year}.`] : []),
    ];
    return { year, dueDate: { nec: rules.due.form1099Nec, misc: rules.due.form1099MiscElectronic }, payees: decisions, untied, employees, bankLinesInReview, gaps };
  }

  async w2s(org: string, year: number): Promise<W2[]> {
    return buildW2s(await this.store.pay(org, year), rulesFor(year));
  }

  private paid(value: unknown, kind: Source['kind']): Source[] | null {
    if (!Array.isArray(value)) return null;
    return (value as { date: string; cents: number; confirmation: string }[]).map((d) => ({ kind, id: d.confirmation, cents: d.cents, label: d.date }));
  }

  async form941(org: string, year: number, quarter: 1 | 2 | 3 | 4): Promise<Form941> {
    const a = await this.answered(org, this.topic('941', year, quarter));
    return buildForm941(
      {
        statements: await this.store.pay(org, year),
        deposits: this.paid(a.get('deposits'), 'deposit'),
        lookbackTax: (a.get('lookbackTax') as number) ?? null,
        priorQuarterTax: (a.get('priorQuarterTax') as number) ?? null,
        activeOnThe12th: (a.get('activeOnThe12th') as number) ?? null,
      },
      quarter,
      rulesFor(year),
    );
  }

  async form944(org: string, year: number): Promise<Form944> {
    const a = await this.answered(org, this.topic('944', year, 0));
    return buildForm944(
      {
        statements: await this.store.pay(org, year),
        deposits: this.paid(a.get('deposits'), 'deposit'),
        lookbackTax: (a.get('lookbackTax') as number) ?? null,
        toldToFile: a.get('toldToFile') === true,
      },
      rulesFor(year),
    );
  }

  async form940(org: string, year: number): Promise<Form940> {
    const a = await this.answered(org, this.topic('940', year, 0));
    const exempt = a.get('exempt') as number | undefined;
    const form = buildForm940(
      {
        statements: await this.store.pay(org, year),
        exempt: exempt ? [{ kind: 'answer', id: 'exempt', cents: exempt }] : [],
        deposits: this.paid(a.get('deposits'), 'deposit'),
        stateUnemployment: (a.get('stateUnemployment') as StateUnemployment) ?? 'unknown',
      },
      rulesFor(year),
    );
    return form;
  }

  async nc3(org: string, year: number): Promise<Nc3Figures> {
    const a = await this.answered(org, this.topic('NC-3', year, 0));
    return buildNc3({ statements: await this.store.pay(org, year), reported: (a.get('reported') as number) ?? null, on1099s: (a.get('on1099s') as number) ?? null }, rulesFor(year));
  }

  async form1120(org: string, year: number): Promise<{ federal: Form1120; northCarolina: NorthCarolinaEstimate }> {
    const rules = rulesFor(year);
    const [organization, accounts, entries, lines, a] = await Promise.all([
      this.store.organization(org),
      this.store.accounts(org),
      this.store.entries(org, year),
      this.answered(org, 'account-line'),
      this.answered(org, this.topic('1120', year, 0)),
    ]);
    if (organization.fiscalYearEnd !== 12) this.refuse('Books only prepares the 1120 for a calendar year so far.');
    const picked = new Map([...lines].filter(([, line]) => line).map(([id, line]) => [id, line as ReturnLine]));
    const figure = (key: string): Figure | null => (a.has(key) ? known(a.get(key) as number, [{ kind: 'answer', id: key, cents: a.get(key) as number }]) : null);
    const federal = buildForm1120(
      {
        accounts: ledgerActivity(accounts, entries, picked, year),
        taxDepreciation: figure('taxDepreciation'),
        lossCarryforward: figure('lossCarryforward'),
        specialDeductions: figure('specialDeductions'),
        creditsAndOtherTaxes: figure('creditsAndOtherTaxes'),
        payments: this.paid(a.get('payments'), 'deposit'),
        capitalTransactionsReviewed: a.get('capitalTransactionsReviewed') === true,
      },
      rules,
    );
    if (!entries.length) {
      const empty = missing(`The ledger has no posted entries through ${year}.`);
      federal.lines['28'] = empty;
      federal.lines['30'] = empty;
      federal.lines['31'] = empty;
    }
    const northCarolina = estimateNorthCarolina(
      { federalLine28: federal.lines['28'], adjustments: figure('ncAdjustments'), shareInState: (a.get('ncShare') as number) ?? null, netWorth: figure('ncNetWorth') },
      rules,
    );
    return { federal, northCarolina };
  }

  private async content(org: string, form: FormName, year: number, quarter: number, system: FilingSystem): Promise<{ content: FilingContent; gaps: string[] }> {
    const gaps: string[] = [];
    const attempt = <T>(work: () => T, fallback: T): T => {
      try {
        return work();
      } catch (e) {
        gaps.push((e as Error).message);
        return fallback;
      }
    };
    const content: FilingContent = { form, year, quarter, figures: null, files: [] };
    const [filerProfile] = await this.store.profiles(org, 'filer');
    const filer = filerProfile?.data as unknown as FilerInput | undefined;
    const filerSecrets = this.secrets(filerProfile);
    if (!filer) gaps.push('Fill in the company’s own filing details.');
    else if (!filerSecrets.tin) gaps.push('Enter the company’s EIN.');

    const lineGaps = (lines: Record<string, Figure>): string[] => Object.values(lines).flatMap((f) => (f.cents === null ? f.missing : []));

    if (form === '1099-NEC' || form === '1099-MISC') {
      const { payees, gaps: open } = await this.report1099(org, year);
      gaps.push(...open);
      for (const p of payees) if (p.result === 'needs-answer') gaps.push(...p.questions);
      const mine = payees.filter((p) => p.result === 'form-needed').flatMap((p) => p.forms.filter((f) => f.form === form).map((f) => ({ ...p, boxes: f.boxes })));
      for (const p of mine) gaps.push(...p.blockers);
      if (!mine.length) gaps.push(`Nobody needs a ${form} for ${year}.`);
      content.figures = mine.map((p) => ({ vendorId: p.vendorId, name: p.name, boxes: p.boxes }));
      const template = (await this.answered(org, `template:${year}`)).get(form) as string | undefined;
      if (!template) gaps.push(`Upload the IRS’s ${year} ${form} template from its portal.`);
      if (!gaps.length && template && filer) {
        const profiles = await this.store.profiles(org, 'payee');
        const payer: FilingParty = { tin: filerSecrets.tin as string, tinType: 'EIN', businessName: filer.name, address: filer.address, phone: filer.contactPhone, email: filer.contactEmail };
        const files = attempt(
          () =>
            fillIrisTemplate(template, {
              taxYear: year,
              form,
              payer,
              rowsPerFile: rulesFor(year).irisRowsPerCsv,
              records: mine.map((p) => {
                const profile = profiles.find((x) => x.subjectId === p.vendorId) as StoredProfile;
                const d = profile.data as unknown as PayeeInput;
                return {
                  accountNumber: p.vendorId.replace(/[^A-Za-z0-9]/g, '').slice(-20),
                  recipient: {
                    tin: this.secrets(profile).tin as string,
                    tinType: d.tinType as TinType,
                    businessName: d.businessName,
                    firstName: d.firstName,
                    middleName: d.middleName,
                    lastName: d.lastName,
                    address: d.address as PostalAddress,
                  },
                  boxes: Object.fromEntries(Object.entries(p.boxes).map(([b, f]) => [b, f?.cents ?? 0])) as Partial<Record<BoxCode, number>>,
                };
              }),
            }),
          [],
        );
        content.files = files.map((text, i) => ({ name: `${form}-${year}-${i + 1}.csv`, text }));
      }
    } else if (form === 'W-2') {
      const [w2s, profiles] = await Promise.all([this.w2s(org, year), this.store.profiles(org, 'worker')]);
      if (!w2s.length) gaps.push(`There are no ${year} paychecks in Books.`);
      content.figures = w2s;
      const people: Efw2Employee[] = [];
      for (const w2 of w2s) {
        const profile = profiles.find((p) => p.subjectId === w2.employeeId);
        const ssn = this.secrets(profile).tin;
        gaps.push(...w2.problems.map((p) => `${w2.employeeId}: ${p}`), ...[...lineGaps(w2.boxes), ...w2.states.flatMap((s) => lineGaps({ wages: s.wages, tax: s.tax }))].map((p) => `${w2.employeeId}: ${p}`));
        if (!profile || !ssn) gaps.push(`${w2.employeeId}: enter their Social Security number and address.`);
        else people.push({ ...(profile.data as unknown as WorkerInput), ssn, w2 });
      }
      if (filer && !filer.bsoUserId) gaps.push('Enter the user ID from your Social Security employer account.');
      if (!gaps.length && filer) {
        const employer: Efw2Employer = {
          ein: filerSecrets.tin as string,
          name: filer.name,
          address: filer.address,
          contact: { name: filer.contactName, phone: filer.contactPhone, email: filer.contactEmail },
          closedThisYear: filer.closedThisYear === true,
          bsoUserId: filer.bsoUserId as string,
          ncWithholdingAccount: filerSecrets.ncWithholdingAccount,
        };
        gaps.push(...checkEfw2(employer, people));
        const inNc = people.filter((p) => p.w2.states.some((s) => s.state === 'NC'));
        const write = (who: Efw2Employee[]): string => (gaps.length ? '' : attempt(() => writeEfw2(employer, who, { withStates: true }), ''));
        const text = write(people);
        const ncText = inNc.length && inNc.length < people.length ? write(inNc) : '';
        if (text) content.files = [{ name: `W2-${year}.txt`, text }, ...(ncText ? [{ name: `W2-${year}-NC.txt`, text: ncText }] : [])];
      }
    } else if (form === '941') {
      if (![1, 2, 3, 4].includes(quarter)) this.refuse('Pick a quarter.');
      const f = await this.form941(org, year, quarter as 1 | 2 | 3 | 4);
      content.figures = f;
      gaps.push(...lineGaps(f.lines), ...f.problems);
      if ((await this.answered(org, this.topic('944', year, 0))).get('toldToFile') === true) gaps.push(`This company files one Form 944 for ${year}, not Form 941.`);
    } else if (form === '944') {
      const f = await this.form944(org, year);
      content.figures = f;
      gaps.push(...lineGaps(f.lines), ...f.problems);
    } else if (form === '940') {
      const f = await this.form940(org, year);
      content.figures = f;
      gaps.push(...lineGaps(f.lines), ...f.problems);
    } else if (form === 'NC-3') {
      const f = await this.nc3(org, year);
      content.figures = f;
      gaps.push(...lineGaps(f.lines), ...f.problems);
      if (filer && !filerSecrets.ncWithholdingAccount) gaps.push('Enter the NC withholding account number.');
    } else {
      const f = await this.form1120(org, year);
      content.figures = f;
      gaps.push(...lineGaps(f.federal.lines));
      if (f.federal.balanceSheetRequired !== false) gaps.push(...Object.values(f.federal.balanceSheet).flatMap((b) => [...b.opening.missing, ...b.closing.missing]));
      gaps.push(...f.federal.problems.filter((p) => p.includes('does not balance') || p.includes('does not tie')));
    }
    if (system === 'production' && this.lastDay(form, year, quarter) >= today()) gaps.push('The period is not over yet.');
    return { content, gaps: [...new Set(gaps)] };
  }

  async check(org: string, form: FormName, year: number, quarter: number): Promise<{ figures: unknown; gaps: string[]; contentHash: string }> {
    rulesFor(year);
    const { content, gaps } = await this.content(org, form, year, form === '941' ? quarter : 0, 'production');
    return { figures: content.figures, gaps, contentHash: contentHash(content) };
  }

  async paychecks(org: string, year: number): Promise<ImportedPay[]> {
    return this.store.pay(org, year);
  }

  async officialForm(org: string, form: string, year: number, quarter: number): Promise<{ name: string; data: Uint8Array; draft: boolean }> {
    const name = OFFICIAL_FORMS.find((f) => f === form) as OfficialFormName;
    if (!name) this.refuse('Books does not fill in that form.');
    if (name === '941' && ![1, 2, 3, 4].includes(quarter)) this.refuse('Pick a quarter.');
    const q = name === '941' ? quarter : 0;
    const { content, gaps } = await this.content(org, name, year, q, 'production');
    const [profile] = await this.store.profiles(org, 'filer');
    const filer = { name: '', address: { line1: '', city: '', state: '', zip: '' }, contactName: '', contactPhone: '', ...(profile?.data as Partial<FilerInput> | undefined), ein: this.secrets(profile).tin ?? '' };
    const draft = gaps.length > 0;
    const data = await fillOfficialForm(name, { year, quarter: q, filer, figures: content.figures as OfficialFormInput['figures'], draft });
    return { name: `Form-${name}-${year}${q ? `-Q${q}` : ''}${draft ? '-draft' : ''}.pdf`, data, draft };
  }

  private lastDay(form: FormName, year: number, quarter: number): string {
    return form === '941' ? `${year}-${['03-31', '06-30', '09-30', '12-31'][quarter - 1]}` : `${year}-12-31`;
  }

  async prepareFiling(org: string, form: FormName, year: number, quarter: number, system: FilingSystem, by: Person): Promise<StoredFiling> {
    if (!FORMS.includes(form)) this.refuse('Books does not prepare that form.');
    if (system !== 'test' && system !== 'production') this.refuse('Pick a practice filing or a real one.');
    rulesFor(year);
    const q = form === '941' ? quarter : 0;
    const open = (await this.store.filings(org, year)).find((f) => f.form === form && f.quarter === q && f.system === system && ['sent', 'accepted'].includes(f.state));
    if (open) this.refuse(`A ${form} for this period was already sent. A change needs a corrected form, which Books does not prepare yet.`);
    const { content, gaps } = await this.content(org, form, year, q, system);
    return this.store.addFiling(org, { ...prepare(content, gaps, system), form, year, quarter: q, content: this.box.seal(JSON.stringify(content)), createdBy: by.userId, note: null });
  }

  private async need(org: string, id: string): Promise<StoredFiling> {
    const filing = await this.store.filing(org, id);
    if (!filing) throw new FilingError('That filing is not in Books.');
    return filing;
  }

  async view(org: string, id: string): Promise<Omit<StoredFiling, 'content'> & { figures: unknown; files: string[] }> {
    const { content, ...filing } = await this.need(org, id);
    const c = JSON.parse(this.box.open(content)) as FilingContent;
    return { ...filing, figures: c.figures, files: c.files.map((f) => f.name) };
  }

  async list(org: string, year: number): Promise<Omit<StoredFiling, 'content'>[]> {
    return (await this.store.filings(org, year)).map(({ content: _sealed, ...f }) => f);
  }

  async approveFiling(org: string, id: string, seenHash: string, typedName: string, by: Person): Promise<void> {
    const filing = await this.need(org, id);
    await this.move(org, filing, approve(filing, { ...by, name: typedName }, seenHash));
  }

  async filesToSend(org: string, id: string): Promise<{ name: string; text: string }[]> {
    const filing = await this.need(org, id);
    const now = await this.content(org, filing.form as FormName, filing.year, filing.quarter, filing.system);
    assertCanSend(filing, now.content, this.settings);
    if (!now.content.files.length) this.refuse(`Books cannot send the ${filing.form} itself yet. The figures are ready to copy.`);
    return now.content.files;
  }

  async recordSent(org: string, id: string, receipt: string): Promise<void> {
    const filing = await this.need(org, id);
    await this.move(org, filing, markSent(filing, receipt));
  }

  async recordAnswer(org: string, id: string, accepted: boolean, note: string): Promise<void> {
    const filing = await this.need(org, id);
    await this.move(org, filing, markAnswered(filing, accepted), note);
  }

  private async move(org: string, filing: StoredFiling, next: FilingRecord, note?: string): Promise<void> {
    const { state, system, contentHash, gaps, approval, receipt } = next;
    if (!(await this.store.changeFiling(org, filing.id, filing.state, { state, system, contentHash, gaps, approval, receipt }, note))) {
      throw new FilingError('Someone else changed this filing. Open it again.');
    }
  }

  private refuse(problem: string | null | undefined): void {
    if (problem) throw new FilingError(problem);
  }
}
