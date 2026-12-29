import { useState } from 'react';
import { usePayroll, usePayrollAction, type PayrollSettings } from '../../hooks/usePayroll';
import { useAuth } from '../../stores/authStore';
import { Loading, Pick, Problem, Section, Text } from '../filings/parts';
import { Check, dollars } from './fields';

export const SCHEDULES: [string, string][] = [
  ['weekly', 'Every week'],
  ['biweekly', 'Every two weeks'],
  ['semimonthly', 'Twice a month'],
  ['monthly', 'Every month'],
];

const ACCOUNTS: [string, string][] = [
  ['wagesExpense', 'Gross wages'],
  ['employerTaxExpense', 'Employer payroll taxes'],
  ['benefitsExpense', 'Employer benefit costs'],
  ['taxesPayable', 'Payroll taxes owed'],
  ['benefitsPayable', 'Deductions and benefits owed'],
  ['netPayPayable', 'Take-home pay owed'],
];

function SettingsForm({ s }: { s: PayrollSettings }) {
  const isAdmin = useAuth((x) => x.user?.role) === 'ADMIN';
  const save = usePayrollAction<PayrollSettings>();
  const [f, setF] = useState({
    companyName: s.companyName,
    frequency: s.frequency,
    overtimeMultiplier: String(s.overtimeMultiplier),
    sutaRatePercent: s.sutaRatePercent ? String(s.sutaRatePercent) : '',
    sutaWageBase: dollars(s.sutaWageBaseCents),
  });
  const [accounts, setAccounts] = useState(s.accounts);
  const [ach, setAch] = useState({ odfiRouting: s.ach.odfiRouting, odfiName: s.ach.odfiName, originId: s.ach.originId, companyId: s.ach.companyId, companyName: s.ach.companyName, offsetRouting: s.ach.offsetRouting, offsetType: s.ach.offsetType as string, offsetAccount: '' });
  const [balanced, setBalanced] = useState(s.ach.balanced);
  const set = (k: keyof typeof f) => (v: string) => setF({ ...f, [k]: v });
  const bank = (k: keyof typeof ach) => (v: string) => setAch({ ...ach, [k]: v });
  const submit = () =>
    save.mutate(
      { method: 'PUT', path: 'settings', body: { ...f, accounts, ach: { ...ach, offsetAccount: ach.offsetAccount.trim() || undefined, balanced } } },
      { onSuccess: () => setAch({ ...ach, offsetAccount: '' }) },
    );
  return (
    <>
      <Section title="Pay schedule and rates">
        <fieldset disabled={!isAdmin} className="grid md:grid-cols-2 gap-3">
          <Text label="Company name on pay stubs" value={f.companyName} onChange={set('companyName')} />
          <Pick label="Pay schedule" value={f.frequency} options={SCHEDULES} onChange={set('frequency')} />
          <Text label="Overtime pays (times the hourly rate)" value={f.overtimeMultiplier} onChange={set('overtimeMultiplier')} inputMode="decimal" />
          <span />
          <Text label="State unemployment rate (%)" value={f.sutaRatePercent} onChange={set('sutaRatePercent')} inputMode="decimal" />
          <Text label="State unemployment wage base ($)" value={f.sutaWageBase} onChange={set('sutaWageBase')} inputMode="decimal" />
        </fieldset>
      </Section>
      <Section title="Direct deposit" note="Your bank gives you these when it turns on ACH payroll files.">
        <fieldset disabled={!isAdmin} className="grid md:grid-cols-2 gap-3">
          <Text label="Your bank’s routing number" value={ach.odfiRouting} onChange={bank('odfiRouting')} maxLength={9} inputMode="numeric" />
          <Text label="Your bank’s name" value={ach.odfiName} onChange={bank('odfiName')} maxLength={23} />
          <Text label="Origin ID" value={ach.originId} onChange={bank('originId')} maxLength={10} />
          <Text label="Company ID" value={ach.companyId} onChange={bank('companyId')} maxLength={10} />
          <Text label="Name on employees’ bank statements" value={ach.companyName} onChange={bank('companyName')} maxLength={16} />
          <div className="self-end pb-2">
            <Check label="My bank wants balanced files" checked={balanced} onChange={setBalanced} />
          </div>
          {balanced && (
            <>
              <Text label="Company account’s routing number" value={ach.offsetRouting} onChange={bank('offsetRouting')} maxLength={9} inputMode="numeric" />
              <Text label="Company account number" value={ach.offsetAccount} onChange={bank('offsetAccount')} maxLength={17} autoComplete="off" placeholder={s.ach.offsetLast4 ? `On file, ending ${s.ach.offsetLast4}` : ''} />
              <Pick label="Account type" value={ach.offsetType} options={[['checking', 'Checking'], ['savings', 'Savings']]} onChange={bank('offsetType')} />
            </>
          )}
        </fieldset>
      </Section>
      <Section title="Ledger accounts" note="Each paid run posts one entry to these account numbers. Books adds any that are missing.">
        <fieldset disabled={!isAdmin} className="grid md:grid-cols-3 gap-3">
          {ACCOUNTS.map(([k, label]) => (
            <Text key={k} label={label} value={accounts[k] ?? ''} onChange={(v) => setAccounts({ ...accounts, [k]: v })} />
          ))}
        </fieldset>
      </Section>
      <Problem error={save.error} />
      {isAdmin ? (
        <button className="btn-primary" disabled={save.isPending} onClick={submit}>
          {save.isPending ? 'Saving…' : save.isSuccess ? 'Saved' : 'Save'}
        </button>
      ) : (
        <p className="text-sm text-gray-500">An admin can change these.</p>
      )}
    </>
  );
}

export function SettingsTab() {
  const q = usePayroll<PayrollSettings>('settings');
  if (q.isLoading) return <Loading />;
  return q.data ? <SettingsForm s={q.data} /> : <Problem error={q.error} />;
}
