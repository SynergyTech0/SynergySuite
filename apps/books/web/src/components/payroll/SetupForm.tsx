import { useState } from 'react';
import { usePayrollAction, type PayPerson, type Setup } from '../../hooks/usePayroll';
import { Pick, Text } from '../filings/parts';
import { FormModal } from '../ui';
import { Check, dollars, Group } from './fields';

const NEW: Setup = {
  payType: 'salary',
  annualSalaryCents: 0,
  hourlyRateCents: 0,
  filingStatus: '',
  multipleJobs: false,
  dependentsCents: 0,
  otherIncomeCents: 0,
  deductionsCents: 0,
  extraWithholdingCents: 0,
  w4Exempt: false,
  workState: '',
  stateMethod: 'table',
  stateRatePercent: 0,
  stateFilingStatus: '',
  stateAllowances: 0,
  stateExtraWithholdingCents: 0,
  stateExempt: false,
  paymentMethod: 'direct_deposit',
};

export function SetupForm({ person, onClose }: { person: PayPerson; onClose: () => void }) {
  const save = usePayrollAction();
  const s = person.setup ?? NEW;
  const [inPayroll, setInPayroll] = useState(person.setup ? person.inPayroll : true);
  const [f, setF] = useState({
    payType: s.payType as string,
    annualSalary: dollars(s.annualSalaryCents),
    hourlyRate: dollars(s.hourlyRateCents),
    paymentMethod: s.paymentMethod as string,
    filingStatus: s.filingStatus,
    dependents: dollars(s.dependentsCents),
    otherIncome: dollars(s.otherIncomeCents),
    deductions: dollars(s.deductionsCents),
    extraWithholding: dollars(s.extraWithholdingCents),
    workState: s.workState,
    stateMethod: s.stateMethod as string,
    stateRatePercent: s.stateRatePercent ? String(s.stateRatePercent) : '',
    stateFilingStatus: s.stateFilingStatus,
    stateAllowances: s.stateAllowances ? String(s.stateAllowances) : '',
    stateExtraWithholding: dollars(s.stateExtraWithholdingCents),
  });
  const [flags, setFlags] = useState({ multipleJobs: s.multipleJobs, w4Exempt: s.w4Exempt, stateExempt: s.stateExempt });
  const set = (k: keyof typeof f) => (v: string) => setF({ ...f, [k]: v });
  const flag = (k: keyof typeof flags) => (v: boolean) => setFlags({ ...flags, [k]: v });
  return (
    <FormModal
      title={`Pay for ${person.name}`}
      wide
      onClose={onClose}
      onSubmit={() => save.mutate({ method: 'PUT', path: `people/${person.id}/setup`, body: { ...f, ...flags, inPayroll } }, { onSuccess: onClose })}
      submitLabel="Save"
      pending={save.isPending}
      error={save.error}
    >
      <Check label="Include in pay runs" checked={inPayroll} onChange={setInPayroll} />
      <Group title="Pay">
        <Pick label="Paid by" value={f.payType} options={[['salary', 'Salary'], ['hourly', 'The hour']]} onChange={set('payType')} />
        {f.payType === 'salary' ? <Text label="Annual salary ($)" value={f.annualSalary} onChange={set('annualSalary')} inputMode="decimal" /> : <Text label="Hourly rate ($)" value={f.hourlyRate} onChange={set('hourlyRate')} inputMode="decimal" />}
        <Pick label="Paid with" value={f.paymentMethod} options={[['direct_deposit', 'Direct deposit'], ['check', 'Paper check']]} onChange={set('paymentMethod')} />
      </Group>
      <Group title="Form W-4" note="Copy these from the form the person signed.">
        <Pick
          label="Filing status, step 1(c)"
          value={f.filingStatus}
          options={[['', 'Pick one'], ['single', 'Single or married filing separately'], ['married', 'Married filing jointly'], ['head', 'Head of household']]}
          onChange={set('filingStatus')}
        />
        <Text label="Dependents, step 3 ($ a year)" value={f.dependents} onChange={set('dependents')} inputMode="decimal" />
        <Text label="Other income, step 4(a) ($ a year)" value={f.otherIncome} onChange={set('otherIncome')} inputMode="decimal" />
        <Text label="Deductions, step 4(b) ($ a year)" value={f.deductions} onChange={set('deductions')} inputMode="decimal" />
        <Text label="Extra each paycheck, step 4(c) ($)" value={f.extraWithholding} onChange={set('extraWithholding')} inputMode="decimal" />
        <div className="space-y-2 self-end pb-2">
          <Check label="Step 2(c) box is checked" checked={flags.multipleJobs} onChange={flag('multipleJobs')} />
          <Check label="Claims exempt from federal withholding" checked={flags.w4Exempt} onChange={flag('w4Exempt')} />
        </div>
      </Group>
      <Group title="State" note="Copy these from the state form, NC-4 in North Carolina. City and county taxes are not withheld.">
        <Text label="Work state" value={f.workState} onChange={set('workState')} maxLength={2} placeholder="NC" />
        <Pick label="Withholding" value={f.stateMethod} options={[['table', 'The state’s tables'], ['flat', 'A flat percent']]} onChange={set('stateMethod')} />
        {f.stateMethod === 'flat' ? (
          <Text label="Percent of taxable pay" value={f.stateRatePercent} onChange={set('stateRatePercent')} inputMode="decimal" />
        ) : (
          <>
            <Pick
              label="State filing status"
              value={f.stateFilingStatus}
              options={[['', 'Same as the W-4'], ['single', 'Single'], ['married', 'Married'], ['head', 'Head of household']]}
              onChange={set('stateFilingStatus')}
            />
            <Text label="Allowances" value={f.stateAllowances} onChange={set('stateAllowances')} inputMode="numeric" />
            <Text label="Extra state tax each paycheck ($)" value={f.stateExtraWithholding} onChange={set('stateExtraWithholding')} inputMode="decimal" />
          </>
        )}
        <div className="self-end pb-2">
          <Check label="Claims exempt from state withholding" checked={flags.stateExempt} onChange={flag('stateExempt')} />
        </div>
      </Group>
    </FormModal>
  );
}
