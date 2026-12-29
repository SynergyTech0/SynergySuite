import { useState } from 'react';
import { RefreshCw, UserPlus } from 'lucide-react';
import type { Worker } from '../../hooks/useEfile';
import { usePayroll, usePayrollAction, type Deduction, type PayPerson } from '../../hooks/usePayroll';
import { useAuth } from '../../stores/authStore';
import { Loading, Pick, Problem, Text } from '../filings/parts';
import { WorkerForm } from '../filings/WorkerForm';
import { FormModal } from '../ui';
import { dollars, money } from './fields';
import { SetupForm } from './SetupForm';

const KINDS: [string, string][] = [
  ['pretax_retirement', '401(k) or 403(b), before tax'],
  ['pretax_benefit', 'Health, dental, vision, FSA or HSA, before tax'],
  ['roth_retirement', 'Roth retirement, after tax'],
  ['posttax', 'Garnishment, loan or dues, after tax'],
];

function AddPerson({ onClose }: { onClose: () => void }) {
  const save = usePayrollAction();
  const [f, setF] = useState({ name: '', email: '', title: '', startDate: '' });
  const set = (k: keyof typeof f) => (v: string) => setF({ ...f, [k]: v });
  return (
    <FormModal title="Add someone who is not in HR" onClose={onClose} onSubmit={() => save.mutate({ path: 'people', body: f }, { onSuccess: onClose })} submitLabel="Add" pending={save.isPending} error={save.error}>
      <Text label="Name" value={f.name} onChange={set('name')} />
      <Text label="Email" type="email" value={f.email} onChange={set('email')} />
      <Text label="Job title" value={f.title} onChange={set('title')} />
      <Text label="Start date" type="date" value={f.startDate} onChange={set('startDate')} />
    </FormModal>
  );
}

function BankForm({ person, onClose }: { person: PayPerson; onClose: () => void }) {
  const save = usePayrollAction();
  const [f, setF] = useState({ routing: '', account: '', type: person.bankType as string });
  const set = (k: keyof typeof f) => (v: string) => setF({ ...f, [k]: v });
  return (
    <FormModal
      title={`Bank account for ${person.name}`}
      onClose={onClose}
      onSubmit={() => save.mutate({ method: 'PUT', path: `people/${person.id}/bank`, body: f }, { onSuccess: onClose })}
      submitLabel="Save"
      pending={save.isPending}
      error={save.error}
      disabled={!f.routing.trim() || !f.account.trim()}
    >
      <p className="text-sm text-gray-500">{person.bankLast4 ? `The account on file ends in ${person.bankLast4}. Saving replaces it.` : 'Stored encrypted. Only the last four digits show again.'}</p>
      <Text label="Routing number" value={f.routing} onChange={set('routing')} inputMode="numeric" maxLength={9} autoComplete="off" />
      <Text label="Account number" value={f.account} onChange={set('account')} maxLength={17} autoComplete="off" />
      <Pick label="Account type" value={f.type} options={[['checking', 'Checking'], ['savings', 'Savings']]} onChange={set('type')} />
    </FormModal>
  );
}

function DeductionForm({ person, deduction, onClose }: { person: PayPerson; deduction?: Deduction; onClose: () => void }) {
  const save = usePayrollAction();
  const d = deduction;
  const [by, setBy] = useState(d && d.percent !== null ? 'percent' : 'amount');
  const [f, setF] = useState({
    name: d?.name ?? '',
    kind: d?.kind ?? 'pretax_benefit',
    value: d ? (d.percent !== null ? String(d.percent) : dollars(d.amountCents)) : '',
    annualLimit: dollars(d?.annualLimitCents),
    matchPercent: d?.matchPercent ? String(d.matchPercent) : '',
    matchCapPercent: d?.matchCapPercent ? String(d.matchCapPercent) : '',
  });
  const set = (k: keyof typeof f) => (v: string) => setF({ ...f, [k]: v });
  const path = `people/${person.id}/deductions${d ? `/${d.id}` : ''}`;
  const { value, ...rest } = f;
  return (
    <FormModal
      title={d ? `Change ${d.name}` : `Add a deduction for ${person.name}`}
      onClose={onClose}
      onSubmit={() => save.mutate({ method: d ? 'PUT' : 'POST', path, body: { ...rest, [by]: value } }, { onSuccess: onClose })}
      submitLabel="Save"
      pending={save.isPending}
      error={save.error}
    >
      <Text label="Name" value={f.name} onChange={set('name')} placeholder="Health insurance" />
      <Pick label="Kind" value={f.kind} options={KINDS} onChange={set('kind')} />
      <div className="grid grid-cols-2 gap-3">
        <Pick label="Each paycheck" value={by} options={[['amount', 'A fixed amount'], ['percent', 'A percent of pay']]} onChange={setBy} />
        <Text label={by === 'percent' ? 'Percent' : 'Amount ($)'} value={value} onChange={set('value')} inputMode="decimal" />
        <Text label="Most in a year ($)" value={f.annualLimit} onChange={set('annualLimit')} inputMode="decimal" placeholder="No limit" />
        <Text label="Employer match (%)" value={f.matchPercent} onChange={set('matchPercent')} inputMode="decimal" />
        <Text label="Match up to (% of pay)" value={f.matchCapPercent} onChange={set('matchCapPercent')} inputMode="decimal" placeholder="No limit" />
      </div>
      {d && (
        <button type="button" className="text-sm text-red-600 hover:underline" onClick={() => save.mutate({ method: 'DELETE', path }, { onSuccess: onClose })}>
          Stop this deduction
        </button>
      )}
    </FormModal>
  );
}

function TaxDetails({ person, onClose }: { person: PayPerson; onClose: () => void }) {
  const q = usePayroll<Worker>(`people/${person.id}/tax-details`);
  if (q.data) return <WorkerForm worker={q.data} onClose={onClose} />;
  return q.error ? <Problem error={q.error} /> : null;
}

const paySummary = (p: PayPerson): string => {
  if (!p.setup) return 'No pay details yet';
  const pay = p.setup.payType === 'salary' ? `${money(p.setup.annualSalaryCents)} a year` : `${money(p.setup.hourlyRateCents)} an hour`;
  const how = p.setup.paymentMethod === 'check' ? 'paper check' : p.bankLast4 ? `direct deposit to ${p.bankLast4}` : 'direct deposit, no bank account yet';
  return `${pay}, ${how}`;
};

type Open = { kind: 'pay' | 'bank' | 'tax' | 'deduction'; person: PayPerson; deduction?: Deduction };

export function PeopleTab() {
  const isAdmin = useAuth((s) => s.user?.role) === 'ADMIN';
  const q = usePayroll<PayPerson[]>('people');
  const refresh = usePayrollAction<{ added: number }>();
  const [open, setOpen] = useState<Open | null>(null);
  const [adding, setAdding] = useState(false);
  if (q.isLoading) return <Loading />;
  const close = () => setOpen(null);
  return (
    <>
      <div className="flex items-center justify-between gap-3 mb-4">
        <p className="text-sm text-gray-500">Names, titles and dates come from HR. Contractors are not in payroll.</p>
        <div className="flex gap-2 shrink-0">
          <button className="btn-secondary" onClick={() => setAdding(true)}>
            <UserPlus className="w-4 h-4 mr-2" /> Add by hand
          </button>
          <button className="btn-primary" disabled={refresh.isPending} onClick={() => refresh.mutate({ path: 'people/refresh' })}>
            <RefreshCw className="w-4 h-4 mr-2" /> {refresh.isPending ? 'Reading HR…' : 'Read people from HR'}
          </button>
        </div>
      </div>
      <Problem error={q.error || refresh.error} />
      {refresh.data && <p className="text-sm text-green-700 mb-3">{refresh.data.added ? `Added ${refresh.data.added} from HR.` : 'Everyone from HR is here already.'}</p>}
      {!q.data?.length && !q.error && <p className="text-sm text-gray-500 py-8 text-center">Nobody is here yet. Read people from HR to start.</p>}
      {q.data?.map((p) => (
        <section key={p.id} aria-label={p.name} className="bg-white border border-gray-200 rounded-xl p-4 mb-3">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <span className="font-medium text-gray-900">{p.name}</span>
              {!p.active && <span className="ml-2 text-xs text-gray-400">Left</span>}
              {p.setup && !p.inPayroll && <span className="ml-2 text-xs text-gray-400">Not in pay runs</span>}
              <p className="text-sm text-gray-500">{paySummary(p)}</p>
            </div>
            {isAdmin && (
              <div className="flex flex-wrap gap-2">
                {(
                  [
                    ['pay', 'Pay and W-4'],
                    ['bank', 'Bank account'],
                    ['tax', 'W-2 details'],
                    ['deduction', 'Add deduction'],
                  ] as const
                ).map(([kind, label]) => (
                  <button key={kind} className="btn-secondary text-xs py-1.5 px-3" onClick={() => setOpen({ kind, person: p })}>
                    {label}
                  </button>
                ))}
              </div>
            )}
          </div>
          {p.deductions.length > 0 && (
            <ul className="mt-3 text-sm text-gray-600 space-y-1">
              {p.deductions.map((d) => (
                <li key={d.id}>
                  <button className="hover:underline disabled:no-underline" disabled={!isAdmin} onClick={() => setOpen({ kind: 'deduction', person: p, deduction: d })}>
                    {d.name}: {d.percent === null ? money(d.amountCents ?? 0) : `${d.percent}%`} each paycheck
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>
      ))}
      {!isAdmin && <p className="text-sm text-gray-500">An admin can change pay and bank accounts.</p>}
      {adding && <AddPerson onClose={() => setAdding(false)} />}
      {open?.kind === 'pay' && <SetupForm person={open.person} onClose={close} />}
      {open?.kind === 'bank' && <BankForm person={open.person} onClose={close} />}
      {open?.kind === 'tax' && <TaxDetails person={open.person} onClose={close} />}
      {open?.kind === 'deduction' && <DeductionForm person={open.person} deduction={open.deduction} onClose={close} />}
    </>
  );
}
