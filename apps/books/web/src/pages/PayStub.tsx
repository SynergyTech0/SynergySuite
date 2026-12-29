import { useParams } from 'react-router-dom';
import { Loading, Problem } from '../components/filings/parts';
import { money, period } from '../components/payroll/fields';
import { PrintPage } from '../components/payroll/PrintPage';
import { usePayroll, type Line, type Stub } from '../hooks/usePayroll';
import { formatDate } from '../lib/format';

function Lines({ title, lines, total, ytd, ytdTotal, hours }: { title: string; lines: Line[]; total: number; ytd?: Record<string, number>; ytdTotal: number; hours?: boolean }) {
  return (
    <table className="w-full mt-6">
      <thead>
        <tr className="border-b border-gray-300 text-left text-xs text-gray-500">
          <th className="py-1">{title}</th>
          {hours && <th className="text-right">Hours</th>}
          {hours && <th className="text-right">Rate</th>}
          <th className="text-right">This paycheck</th>
          <th className="text-right">This year</th>
        </tr>
      </thead>
      <tbody>
        {lines
          .filter((l) => l.amountCents || l.hours)
          .map((l) => (
            <tr key={l.code} className="border-b border-gray-100">
              <td className="py-1">{l.label}</td>
              {hours && <td className="text-right tabular-nums">{l.hours ?? ''}</td>}
              {hours && <td className="text-right tabular-nums">{l.rateCents ? money(l.rateCents) : ''}</td>}
              <td className="text-right tabular-nums">{money(l.amountCents)}</td>
              <td className="text-right tabular-nums">{ytd ? money(ytd[l.code] ?? 0) : ''}</td>
            </tr>
          ))}
        <tr className="font-semibold">
          <td className="py-1">Total</td>
          {hours && <td />}
          {hours && <td />}
          <td className="text-right tabular-nums">{money(total)}</td>
          <td className="text-right tabular-nums">{money(ytdTotal)}</td>
        </tr>
      </tbody>
    </table>
  );
}

const sum = (o: Record<string, number>): number => Object.values(o).reduce((a, b) => a + b, 0);

export function PayStub() {
  const { id } = useParams();
  const q = usePayroll<Stub>(`paychecks/${id}/stub`, !!id);
  if (q.isLoading) return <Loading />;
  if (!q.data) return <Problem error={q.error} />;
  const { companyName, run, check, ytd } = q.data;
  const { result: r, profile: p } = check;
  return (
    <PrintPage>
      {run.status !== 'paid' && <p className="mb-4 text-amber-800">This is a preview. Pay run {run.number} is {run.status}.</p>}
      <div className="flex justify-between">
        <div>
          <h1 className="text-lg font-semibold">{companyName || 'Pay stub'}</h1>
          <p className="mt-3 font-medium">{check.name}</p>
          <p className="text-gray-500">{[p.title, p.department].filter(Boolean).join(', ')}</p>
        </div>
        <div className="text-right">
          <p>Paid {formatDate(run.payDate)}</p>
          <p className="text-gray-500">{period(run)}</p>
          <p className="text-gray-500">{p.paymentMethod === 'check' ? 'Paper check' : `Direct deposit${p.accountLast4 ? ` to account ending ${p.accountLast4}` : ''}`}</p>
          <p className="mt-2 text-lg font-semibold">{money(r.netCents)}</p>
        </div>
      </div>
      <Lines title="Earnings" lines={r.earnings} total={r.grossCents} ytdTotal={ytd.grossCents} hours />
      <Lines title="Taxes" lines={r.taxes} total={r.taxesCents} ytd={ytd.taxes} ytdTotal={sum(ytd.taxes)} />
      {r.deductions.length > 0 && <Lines title="Deductions" lines={r.deductions} total={r.deductionsCents} ytd={ytd.deductions} ytdTotal={sum(ytd.deductions)} />}
      <p className="mt-6 flex justify-between border-t border-gray-300 pt-2 font-semibold">
        <span>Take-home pay</span>
        <span className="tabular-nums">{money(r.netCents)}</span>
      </p>
      <p className="text-right text-gray-500 tabular-nums">{money(ytd.netCents)} this year</p>
    </PrintPage>
  );
}
