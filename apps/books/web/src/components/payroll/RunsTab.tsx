import { useState } from 'react';
import { Plus } from 'lucide-react';
import { usePayroll, usePayrollAction, type PayRun, type PayrollSettings } from '../../hooks/usePayroll';
import { formatDate, today } from '../../lib/format';
import { Loading, Problem, Text } from '../filings/parts';
import { Card, DataTable, FormModal, StatusPill, type Column } from '../ui';
import { Check, money, period } from './fields';
import { RunView } from './RunView';

export function addDays(day: string, n: number): string {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

const lastDay = (day: string): string => new Date(Date.UTC(Number(day.slice(0, 4)), Number(day.slice(5, 7)), 0)).toISOString().slice(0, 10);

export function nextPeriod(frequency: string, lastEnd: string | undefined, now: string): { start: string; end: string } {
  if (frequency === 'weekly' || frequency === 'biweekly') {
    const days = frequency === 'weekly' ? 7 : 14;
    const start = lastEnd ? addDays(lastEnd, 1) : addDays(now, 1 - days);
    return { start, end: addDays(start, days - 1) };
  }
  const start = lastEnd ? addDays(lastEnd, 1) : `${now.slice(0, 8)}01`;
  if (frequency === 'semimonthly' && start.slice(8) < '16') return { start, end: `${start.slice(0, 8)}15` };
  return { start, end: lastDay(start) };
}

function NewRun({ settings, runs, onClose, onMade }: { settings: PayrollSettings; runs: PayRun[]; onClose: () => void; onMade: (id: string) => void }) {
  const make = usePayrollAction<PayRun>();
  const last = runs.filter((r) => r.status !== 'void' && !r.offCycle).sort((a, b) => b.periodEnd.localeCompare(a.periodEnd))[0];
  const { start, end } = nextPeriod(settings.frequency, last?.periodEnd, today());
  const [f, setF] = useState({ periodStart: start, periodEnd: end, payDate: addDays(end, 5), note: '' });
  const [offCycle, setOffCycle] = useState(false);
  const set = (k: keyof typeof f) => (v: string) => setF({ ...f, [k]: v });
  return (
    <FormModal title="New pay run" onClose={onClose} onSubmit={() => make.mutate({ path: 'runs', body: { ...f, offCycle } }, { onSuccess: (r) => onMade(r.id) })} submitLabel="Start draft" pending={make.isPending} error={make.error}>
      <div className="grid grid-cols-2 gap-3">
        <Text label="Period starts" type="date" value={f.periodStart} onChange={set('periodStart')} />
        <Text label="Period ends" type="date" value={f.periodEnd} onChange={set('periodEnd')} />
        <Text label="Pay date" type="date" value={f.payDate} onChange={set('payDate')} />
      </div>
      <Check label="Off-cycle: bonuses or corrections, without the usual pay" checked={offCycle} onChange={setOffCycle} />
      <Text label="Note" value={f.note} onChange={set('note')} />
      <p className="text-xs text-gray-500">Hours start from each person’s usual week, with approved time off and company holidays from HR. You can change them before approving.</p>
    </FormModal>
  );
}

const columns: Column<PayRun>[] = [
  { key: 'number', header: 'Run', render: (r) => <span className="font-medium text-primary-600">{r.number}</span> },
  { key: 'period', header: 'Pay period', render: (r) => <span>{period(r)}</span> },
  { key: 'payDate', header: 'Pay date', render: (r) => <span>{formatDate(r.payDate)}</span> },
  { key: 'people', header: 'People', align: 'right', render: (r) => <span className="tabular-nums">{r.totals.employees}</span> },
  { key: 'gross', header: 'Gross', align: 'right', render: (r) => <span className="tabular-nums">{money(r.totals.grossCents)}</span> },
  { key: 'net', header: 'Take-home', align: 'right', render: (r) => <span className="tabular-nums font-medium">{money(r.totals.netCents)}</span> },
  {
    key: 'status',
    header: 'Status',
    render: (r) => (
      <span className="flex gap-2">
        <StatusPill status={r.status} />
        {r.status === 'paid' && !r.journalNumber && <StatusPill status="FAILED" label="Not in the ledger" />}
      </span>
    ),
  },
];

export function RunsTab() {
  const runs = usePayroll<PayRun[]>('runs');
  const settings = usePayroll<PayrollSettings>('settings');
  const [open, setOpen] = useState<string | null>(null);
  const [making, setMaking] = useState(false);
  if (open) return <RunView id={open} onBack={() => setOpen(null)} />;
  if (runs.isLoading || settings.isLoading) return <Loading />;
  return (
    <>
      <div className="flex items-center justify-between gap-3 mb-4">
        <p className="text-sm text-gray-500">Books works out the pay and taxes. You approve, send the money through your bank and pay the taxes yourself.</p>
        <button className="btn-primary shrink-0" disabled={!settings.data} onClick={() => setMaking(true)}>
          <Plus className="w-4 h-4 mr-2" /> New pay run
        </button>
      </div>
      <Problem error={runs.error || settings.error} />
      <Card>
        <DataTable columns={columns} rows={runs.data ?? []} rowKey={(r) => r.id} onRowClick={(r) => setOpen(r.id)} emptyMessage="No pay runs yet. Set up people first, then start one." />
      </Card>
      {making && settings.data && (
        <NewRun
          settings={settings.data}
          runs={runs.data ?? []}
          onClose={() => setMaking(false)}
          onMade={(id) => {
            setMaking(false);
            setOpen(id);
          }}
        />
      )}
    </>
  );
}
