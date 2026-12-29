import { useState } from 'react';
import { ArrowLeft } from 'lucide-react';
import { Link } from 'react-router-dom';
import { usePayroll, usePayrollAction, type PayCheck, type RunDetail } from '../../hooks/usePayroll';
import { formatDate } from '../../lib/format';
import { useAuth } from '../../stores/authStore';
import { Gaps, Loading, Problem, Text } from '../filings/parts';
import { Card, DataTable, FormModal, StatCard, StatGrid, StatusPill, type Column } from '../ui';
import { DepositDialog } from './DepositDialog';
import { dollars, money, period } from './fields';

function HoursForm({ check, onClose }: { check: PayCheck; onClose: () => void }) {
  const save = usePayrollAction();
  const h = check.hours;
  const salary = check.profile.payType === 'salary';
  const [f, setF] = useState({
    regular: String(h.regular),
    overtime: String(h.overtime),
    pto: String(h.pto),
    holiday: String(h.holiday),
    sick: String(h.sick),
    bonus: dollars(h.bonusCents),
    ...(salary ? { salaryFraction: String(h.salaryFraction ?? 1) } : {}),
  });
  const set = (k: keyof typeof f) => (v: string) => setF({ ...f, [k]: v });
  const path = `paychecks/${check.id}`;
  return (
    <FormModal
      title={`Hours for ${check.name}`}
      onClose={onClose}
      onSubmit={() => save.mutate({ method: 'PATCH', path, body: f }, { onSuccess: onClose })}
      submitLabel="Save"
      pending={save.isPending}
      error={save.error}
    >
      <div className="grid grid-cols-2 gap-3">
        {!salary && <Text label="Regular hours" value={f.regular} onChange={set('regular')} inputMode="decimal" />}
        <Text label="Overtime hours" value={f.overtime} onChange={set('overtime')} inputMode="decimal" />
        <Text label="Time off hours" value={f.pto} onChange={set('pto')} inputMode="decimal" />
        <Text label="Sick hours" value={f.sick} onChange={set('sick')} inputMode="decimal" />
        <Text label="Holiday hours" value={f.holiday} onChange={set('holiday')} inputMode="decimal" />
        <Text label="Bonus ($)" value={f.bonus} onChange={set('bonus')} inputMode="decimal" />
        {salary && <Text label="Share of the salary (0 to 1)" value={f.salaryFraction ?? '1'} onChange={set('salaryFraction')} inputMode="decimal" />}
      </div>
      {salary && <p className="text-xs text-gray-500">Time off, sick and holiday hours are part of the salary. They show on the stub without changing the pay.</p>}
      <button type="button" className="text-sm text-red-600 hover:underline" onClick={() => save.mutate({ method: 'DELETE', path }, { onSuccess: onClose })}>
        Take out of this pay run
      </button>
    </FormModal>
  );
}

const ASK: Record<string, string> = {
  void: 'Void this pay run? It can’t be undone.',
  pay: 'Mark this pay run paid? It posts to the ledger, and people can see their pay stubs. It doesn’t send any money.',
};

export function RunView({ id, onBack }: { id: string; onBack: () => void }) {
  const isAdmin = useAuth((s) => s.user?.role) === 'ADMIN';
  const q = usePayroll<RunDetail>(`runs/${id}`);
  const act = usePayrollAction();
  const [editing, setEditing] = useState<PayCheck | null>(null);
  const [deposit, setDeposit] = useState(false);
  if (q.isLoading) return <Loading />;
  if (!q.data) return <Problem error={q.error} />;
  const { run, checks } = q.data;
  const draft = run.status === 'draft';
  const step = (action: string, label: string, primary = false) => (
    <button key={action} className={primary ? 'btn-primary' : 'btn-secondary'} disabled={act.isPending} onClick={() => (!ASK[action] || window.confirm(ASK[action])) && act.mutate({ path: `runs/${id}/${action}` })}>
      {label}
    </button>
  );
  const warnings = [...run.warnings, ...checks.flatMap((c) => c.result.warnings.map((w) => `${c.name}: ${w}`))];
  const columns: Column<PayCheck>[] = [
    { key: 'name', header: 'Person', render: (c) => <span className="font-medium">{c.name}</span> },
    { key: 'gross', header: 'Gross', align: 'right', render: (c) => <span className="tabular-nums">{money(c.result.grossCents)}</span> },
    { key: 'taxes', header: 'Taxes', align: 'right', render: (c) => <span className="tabular-nums">{money(c.result.taxesCents)}</span> },
    { key: 'deductions', header: 'Deductions', align: 'right', render: (c) => <span className="tabular-nums">{money(c.result.deductionsCents)}</span> },
    { key: 'net', header: 'Take-home', align: 'right', render: (c) => <span className="tabular-nums font-medium">{money(c.result.netCents)}</span> },
    {
      key: 'actions',
      header: '',
      align: 'right',
      render: (c) => (
        <span className="flex justify-end gap-3 text-primary-700">
          {draft && (
            <button className="hover:underline" onClick={() => setEditing(c)}>
              Hours
            </button>
          )}
          <Link className="hover:underline" to={`/payroll/stubs/${c.id}`}>
            Pay stub
          </Link>
        </span>
      ),
    },
  ];
  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
        <div className="flex items-center gap-3">
          <button className="btn-secondary" onClick={onBack}>
            <ArrowLeft className="w-4 h-4 mr-2" /> Pay runs
          </button>
          <h2 className="font-semibold text-gray-900">Pay run {run.number}</h2>
          <StatusPill status={run.status} />
        </div>
        <div className="flex flex-wrap gap-2">
          {draft && step('recalculate', 'Work out again')}
          {isAdmin && (draft || run.status === 'approved') && step('void', 'Void')}
          {isAdmin && run.status === 'approved' && step('reopen', 'Back to draft')}
          {(run.status === 'approved' || run.status === 'paid') && (
            <button className="btn-secondary" onClick={() => setDeposit(true)}>
              Direct deposit file
            </button>
          )}
          {isAdmin && draft && step('approve', 'Approve', true)}
          {isAdmin && run.status === 'approved' && step('pay', 'Mark paid', true)}
          {isAdmin && run.status === 'paid' && !run.journalNumber && step('post', 'Post to the ledger again', true)}
        </div>
      </div>
      <p className="text-sm text-gray-500 mb-4">
        {period(run)}, paid {formatDate(run.payDate)}
        {run.offCycle && ', off-cycle'}
        {run.note && `. ${run.note}`}
      </p>
      <Problem error={act.error} />
      {run.journalNumber && <p className="text-sm text-green-700 mb-3">In the ledger as {run.journalNumber}.</p>}
      {run.journalError && <p className="text-sm text-red-600 mb-3">The ledger did not take this run: {run.journalError}</p>}
      {warnings.length > 0 && (
        <div className="bg-amber-50 border border-amber-100 rounded-lg p-3 mb-4">
          <Gaps gaps={warnings} />
        </div>
      )}
      <StatGrid>
        <StatCard label="Gross pay" value={money(run.totals.grossCents)} />
        <StatCard label="Take-home pay" value={money(run.totals.netCents)} />
        <StatCard label="Taxes withheld" value={money(run.totals.taxesCents)} />
        <StatCard label="Total cost to the company" value={money(run.totals.grossCents + run.totals.employerTaxesCents + run.totals.employerBenefitsCents)} />
      </StatGrid>
      <Card>
        <DataTable columns={columns} rows={checks} rowKey={(c) => c.id} emptyMessage="Nobody is in this pay run." />
      </Card>
      {!isAdmin && draft && <p className="mt-3 text-sm text-gray-500">An admin approves pay runs.</p>}
      {editing && <HoursForm check={editing} onClose={() => setEditing(null)} />}
      {deposit && <DepositDialog runId={id} onClose={() => setDeposit(false)} />}
    </>
  );
}
