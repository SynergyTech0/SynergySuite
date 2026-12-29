import { useState } from 'react';
import { Link } from 'react-router-dom';
import { formatMoney } from '../../lib/format';
import { useEfile, useEfileAction, type Filing, type Nc3, type PayrollForm, type W2, type Worker } from '../../hooks/useEfile';
import { FilingPanel } from './FilingPanel';
import { LINES_940, LINES_941, LINES_944, LINES_NC3, W2_BOXES } from './labels';
import { AmountAnswer, PaymentsAnswer } from './PaymentsAnswer';
import { due, FigureRow, Gaps, Loading, Pick, Problem, Section } from './parts';
import { WorkerForm } from './WorkerForm';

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
          <AmountAnswer label="People paid for the 12th of the last month" {...ask} name="activeOnThe12th" value={answers.data?.activeOnThe12th} whole />
          <AmountAnswer label="Total tax in the lookback year" help={`July ${year - 2} to June ${year - 1}, all four 941s. Decides how often you deposit.`} {...ask} name="lookbackTax" value={answers.data?.lookbackTax} />
          <AmountAnswer label="Total tax last quarter" help="Line 12 of the 941 before this one." {...ask} name="priorQuarterTax" value={answers.data?.priorQuarterTax} />
        </div>
      </Section>
      <FilingPanel key={quarter} form="941" year={year} quarter={q} />
    </>
  );
}

function Yearly({ year }: { year: number }) {
  const form = useEfile<PayrollForm & { months: number[] }>(`${year}/944`);
  const answers = useEfile<Record<string, unknown>>(`${year}/answers?form=944`);
  const ask = { year, form: '944' };
  const months = (form.data?.months ?? []).map((cents, i) => ({ cents, label: new Date(year, i).toLocaleString('en-US', { month: 'long' }) })).filter((m) => m.cents);
  return (
    <>
      <Section title="Form 944, once a year" note={due(form.data?.dueDate)}>
        <Problem error={form.error || answers.error} />
        {LINES_944.map(([code, label]) => (
          <FigureRow key={code} code={code.replace('-tax', '')} label={label} figure={form.data?.lines[code]} />
        ))}
        {months.map((m) => (
          <div key={m.label} className="flex justify-between text-sm py-1.5 border-b border-gray-100 last:border-0">
            <span className="text-gray-700">
              <span className="inline-block w-12 text-gray-400">13</span>Tax for {m.label}
            </span>
            <span className="tabular-nums text-gray-900">{formatMoney(m.cents, { cents: true })}</span>
          </div>
        ))}
        <div className="mt-3">
          <Gaps gaps={form.data?.problems ?? []} />
        </div>
        <PaymentsAnswer title="Deposits made to the IRS for this year" {...ask} name="deposits" value={answers.data?.deposits} />
        <div className="grid md:grid-cols-2 gap-4 mt-3">
          <AmountAnswer label="Total tax in the lookback year" help={`All payroll tax for ${year - 2}. Enter 0 if there were no wages. Decides how often you deposit.`} {...ask} name="lookbackTax" value={answers.data?.lookbackTax} />
        </div>
      </Section>
      <FilingPanel form="944" year={year} />
    </>
  );
}

function FederalPayrollTax({ year }: { year: number }) {
  const answers = useEfile<Record<string, unknown>>(`${year}/answers?form=944`);
  const save = useEfileAction();
  const yearly = answers.data?.toldToFile === true;
  return (
    <>
      <Section title={`Federal payroll tax form for ${year}`} note="Most companies file Form 941 every quarter. File Form 944 only if an IRS letter tells you to.">
        <Problem error={answers.error || save.error} />
        <Pick
          label="Federal payroll tax form"
          value={yearly ? '944' : '941'}
          options={[
            ['941', 'Form 941, every quarter'],
            ['944', 'Form 944, once a year'],
          ]}
          onChange={(v) => save.mutate({ path: `${year}/answers`, body: { form: '944', quarter: 0, key: 'toldToFile', value: v === '944' } })}
        />
      </Section>
      {yearly ? <Yearly year={year} /> : <Quarter year={year} />}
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

function NorthCarolina({ year }: { year: number }) {
  const form = useEfile<Nc3>(`${year}/nc3`);
  const answers = useEfile<Record<string, unknown>>(`${year}/answers?form=NC-3`);
  const months = (form.data?.months ?? []).map((figure, i) => ({ figure, label: new Date(year, i).toLocaleString('en-US', { month: 'long' }) })).filter((m) => m.figure.cents);
  const ask = { year, form: 'NC-3' };
  return (
    <>
      <Section title="Form NC-3, North Carolina’s yearly form" note={due(form.data?.dueDate)}>
        <Problem error={form.error || answers.error} />
        {months.map((m) => (
          <FigureRow key={m.label} label={`Withheld in ${m.label}`} figure={m.figure} />
        ))}
        {LINES_NC3.map(([code, label]) => (
          <FigureRow key={code} label={label} figure={form.data?.lines?.[code]} />
        ))}
        <div className="mt-3">
          <Gaps gaps={form.data?.problems ?? []} />
        </div>
        <div className="grid md:grid-cols-2 gap-4 mt-3">
          <AmountAnswer label="Tax reported on NC-5 returns" help={`All ${year} NC-5 returns added together.`} {...ask} name="reported" value={answers.data?.reported} />
          <AmountAnswer label="NC tax withheld on 1099s" help="Enter 0 if there was none." {...ask} name="on1099s" value={answers.data?.on1099s} />
        </div>
      </Section>
      <FilingPanel form="NC-3" year={year} />
    </>
  );
}

export function PayrollTab({ year }: { year: number }) {
  const workers = useEfile<Worker[]>(`${year}/workers`);
  const w2s = useEfile<W2[]>(`${year}/w2`);
  const load = useEfileAction<{ imported: number; problems: string[]; unusedColumns: string[] }>('POST');
  const filings = useEfile<Filing[]>(`${year}/filings`);
  const copies = filings.data?.some((f) => f.form === 'W-2' && f.system === 'production' && ['approved', 'sent', 'accepted'].includes(f.state));
  const [editing, setEditing] = useState<Worker | null>(null);
  const elsewhere = [...new Set((w2s.data ?? []).flatMap((w) => w.states.map((s) => s.state)))].filter((s) => s !== 'NC').sort();
  if (workers.isLoading || w2s.isLoading) return <Loading />;
  const read = async (file?: File) => {
    if (file) load.mutate({ path: 'pay', body: { text: await file.text() } });
  };
  return (
    <>
      <Section title="Paychecks" note="Paid pay runs in Books are here already. For paychecks from another payroll provider, add its CSV export of every paycheck. Pay taxed by two states goes in the columns State 2, State wages 2 and State income tax 2. Tax that was due but not taken out goes in the columns Federal income tax not withheld, Social Security not withheld and Medicare not withheld: the company owes it, and the W-2 leaves it out. Loading the same pay dates again replaces them.">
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
        {elsewhere.length > 0 && <p className="text-sm text-gray-600 mb-3">Books does not make the W-2 filing for {elsewhere.join(' or ')}. Send it on the state’s own site, using these figures.</p>}
        {!w2s.data?.length && <p className="text-sm text-gray-500">There are no {year} paychecks in Books.</p>}
        {w2s.data?.map((w) => {
          const worker = workers.data?.find((x) => x.employeeId === w.employeeId);
          return (
            <div key={w.employeeId} className="border border-gray-200 rounded-lg p-4 mb-3">
              <div className="flex justify-between mb-2">
                <span className="font-medium">{worker?.name ?? w.employeeId}</span>
                {worker && (
                  <span className="flex gap-2">
                    {copies && (
                      <Link className="btn-secondary text-xs py-1.5 px-3" to={`/payroll/w2/${year}/${encodeURIComponent(w.employeeId)}`}>
                        Employee copies
                      </Link>
                    )}
                    <button className="btn-secondary text-xs py-1.5 px-3" onClick={() => setEditing(worker)}>
                      W-2 details
                    </button>
                  </span>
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
      <NorthCarolina year={year} />
      <FederalPayrollTax year={year} />
      <Unemployment year={year} />
      {editing && <WorkerForm worker={editing} onClose={() => setEditing(null)} />}
    </>
  );
}
