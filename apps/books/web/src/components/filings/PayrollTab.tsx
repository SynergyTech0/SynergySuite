import { useState } from 'react';
import { useEfile, useEfileAction, type Address, type PayrollForm, type W2, type Worker } from '../../hooks/useEfile';
import { FormModal } from '../ui';
import { FilingPanel } from './FilingPanel';
import { LINES_940, LINES_941, W2_BOXES } from './labels';
import { AmountAnswer, PaymentsAnswer } from './PaymentsAnswer';
import { AddressFields, blankAddress, due, FigureRow, Gaps, Loading, Pick, Problem, Section, Text, tidyAddress } from './parts';

function WorkerForm({ worker, onClose }: { worker: Worker; onClose: () => void }) {
  const save = useEfileAction();
  const [last = '', first = ''] = worker.name.includes(',') ? worker.name.split(',').map((s) => s.trim()) : [worker.name.split(' ').slice(1).join(' '), worker.name.split(' ')[0]];
  const [f, setF] = useState({ firstName: worker.details?.firstName ?? first, middleName: worker.details?.middleName ?? '', lastName: worker.details?.lastName ?? last, ssn: '' });
  const [plan, setPlan] = useState(worker.details?.retirementPlan ?? false);
  const [address, setAddress] = useState<Address>({ ...blankAddress, ...worker.details?.address });
  const set = (k: keyof typeof f) => (v: string) => setF({ ...f, [k]: v });
  return (
    <FormModal
      title={`W-2 details for ${worker.name}`}
      onClose={onClose}
      onSubmit={() =>
        save.mutate(
          {
            path: `workers/${encodeURIComponent(worker.employeeId)}`,
            body: {
              firstName: f.firstName.trim(),
              ...(f.middleName.trim() ? { middleName: f.middleName.trim() } : {}),
              lastName: f.lastName.trim(),
              address: tidyAddress(address),
              retirementPlan: plan,
              ...(f.ssn.trim() ? { ssn: f.ssn.trim() } : {}),
            },
          },
          { onSuccess: onClose },
        )
      }
      submitLabel="Save"
      pending={save.isPending}
      error={save.error}
    >
      <div className="grid grid-cols-3 gap-3">
        <Text label="First name" value={f.firstName} onChange={set('firstName')} />
        <Text label="Middle" value={f.middleName} onChange={set('middleName')} />
        <Text label="Last name" value={f.lastName} onChange={set('lastName')} />
      </div>
      <Text label="Social Security number" value={f.ssn} onChange={set('ssn')} placeholder={worker.ssn ?? '9 digits'} autoComplete="off" />
      <AddressFields value={address} onChange={setAddress} />
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" checked={plan} onChange={(e) => setPlan(e.target.checked)} />
        Covered by a retirement plan at work
      </label>
    </FormModal>
  );
}

function Quarter({ year }: { year: number }) {
  const [quarter, setQuarter] = useState('1');
  const form = useEfile<PayrollForm>(`${year}/941?quarter=${quarter}`);
  const answers = useEfile<Record<string, unknown>>(`${year}/answers?form=941&quarter=${quarter}`);
  const q = Number(quarter);
  const ask = { year, form: '941', quarter: q };
  return (
    <>
      <Section
        title="Form 941, each quarter"
        note={due(form.data?.dueDate)}
        actions={
          <Pick
            label="Quarter"
            value={quarter}
            options={[
              ['1', 'January to March'],
              ['2', 'April to June'],
              ['3', 'July to September'],
              ['4', 'October to December'],
            ]}
            onChange={setQuarter}
          />
        }
      >
        <Problem error={form.error || answers.error} />
        {LINES_941.map(([code, label]) => (
          <FigureRow key={code} code={code.replace('-tax', '')} label={label} figure={form.data?.lines[code]} count={code === '1'} />
        ))}
        <div className="mt-3">
          <Gaps gaps={form.data?.problems ?? []} />
        </div>
        <PaymentsAnswer key={`d${quarter}`} title="Deposits made to the IRS for this quarter" {...ask} name="deposits" value={answers.data?.deposits} />
        <div key={`a${quarter}`} className="grid md:grid-cols-3 gap-4 mt-3">
          <AmountAnswer label="People paid for the 12th of the first month" {...ask} name="activeOnThe12th" value={answers.data?.activeOnThe12th} whole />
          <AmountAnswer label="Total tax in the lookback year" help={`July ${year - 2} to June ${year - 1}, all four 941s. Decides how often you deposit.`} {...ask} name="lookbackTax" value={answers.data?.lookbackTax} />
          <AmountAnswer label="Total tax last quarter" help="Line 12 of the 941 before this one." {...ask} name="priorQuarterTax" value={answers.data?.priorQuarterTax} />
        </div>
      </Section>
      <FilingPanel key={quarter} form="941" year={year} quarter={q} />
    </>
  );
}

function Unemployment({ year }: { year: number }) {
  const form = useEfile<PayrollForm>(`${year}/940`);
  const answers = useEfile<Record<string, unknown>>(`${year}/answers?form=940`);
  const save = useEfileAction();
  return (
    <>
      <Section title="Form 940, unemployment tax" note={due(form.data?.dueDate)}>
        <Problem error={form.error || save.error} />
        {LINES_940.map(([code, label]) => (
          <FigureRow key={code} code={code} label={label} figure={form.data?.lines[code]} />
        ))}
        <div className="mt-3 max-w-lg">
          <Gaps gaps={form.data?.problems ?? []} />
          <Pick
            label="State unemployment tax for the year"
            value={(answers.data?.stateUnemployment as string) ?? 'unknown'}
            options={[
              ['unknown', 'Not answered'],
              ['paid-in-full-on-time', 'All paid on time'],
              ['late-or-partly-excluded', 'Some paid late, or some pay was exempt'],
              ['all-excluded', 'All pay was exempt'],
            ]}
            onChange={(value) => save.mutate({ path: `${year}/answers`, body: { form: '940', quarter: 0, key: 'stateUnemployment', value } })}
          />
        </div>
        <PaymentsAnswer title="Unemployment tax deposits made to the IRS" year={year} form="940" name="deposits" value={answers.data?.deposits} />
      </Section>
      <FilingPanel form="940" year={year} />
    </>
  );
}

export function PayrollTab({ year }: { year: number }) {
  const workers = useEfile<Worker[]>(`${year}/workers`);
  const w2s = useEfile<W2[]>(`${year}/w2`);
  const load = useEfileAction<{ imported: number; problems: string[]; unusedColumns: string[] }>('POST');
  const [editing, setEditing] = useState<Worker | null>(null);
  if (workers.isLoading || w2s.isLoading) return <Loading />;
  const read = async (file?: File) => {
    if (file) load.mutate({ path: 'pay', body: { text: await file.text() } });
  };
  return (
    <>
      <Section title="Paychecks" note="Add a CSV export of every paycheck from your payroll provider. Loading the same pay dates again replaces them.">
        <Problem error={workers.error || w2s.error || load.error} />
        <input type="file" accept=".csv" aria-label="Paycheck export" onChange={(e) => read(e.target.files?.[0])} />
        {load.data && (
          <div className="mt-3 space-y-2">
            {load.data.problems.length ? (
              <>
                <p className="text-sm text-red-600">Nothing was loaded.</p>
                <Gaps gaps={load.data.problems} />
              </>
            ) : (
              <p className="text-sm text-green-700">Loaded {load.data.imported} paychecks.</p>
            )}
            {load.data.unusedColumns.length > 0 && <p className="text-sm text-gray-500">Not used: {load.data.unusedColumns.join(', ')}.</p>}
          </div>
        )}
      </Section>
      <Section title="W-2s" note={`Due February 1, ${year + 1}, to workers and Social Security.`}>
        {!w2s.data?.length && <p className="text-sm text-gray-500">There are no {year} paychecks in Books.</p>}
        {w2s.data?.map((w) => {
          const worker = workers.data?.find((x) => x.employeeId === w.employeeId);
          return (
            <div key={w.employeeId} className="border border-gray-200 rounded-lg p-4 mb-3">
              <div className="flex justify-between mb-2">
                <span className="font-medium">{worker?.name ?? w.employeeId}</span>
                {worker && (
                  <button className="btn-secondary text-xs py-1.5 px-3" onClick={() => setEditing(worker)}>
                    W-2 details
                  </button>
                )}
              </div>
              <Gaps gaps={[...(worker?.ssn && worker.details ? [] : ['Needs a Social Security number and address.']), ...w.problems]} />
              {Object.entries(w.boxes).map(([box, figure]) => (
                <FigureRow key={box} label={W2_BOXES[box] ?? box} figure={figure} />
              ))}
              {w.states.flatMap((s) => [
                <FigureRow key={`${s.state}w`} label={`Box 16, ${s.state} wages`} figure={s.wages} />,
                <FigureRow key={`${s.state}t`} label={`Box 17, ${s.state} income tax`} figure={s.tax} />,
              ])}
            </div>
          );
        })}
      </Section>
      <FilingPanel form="W-2" year={year} />
      <Quarter year={year} />
      <Unemployment year={year} />
      {editing && <WorkerForm worker={editing} onClose={() => setEditing(null)} />}
    </>
  );
}
