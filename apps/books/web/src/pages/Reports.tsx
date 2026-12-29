import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import clsx from 'clsx';
import { ArrowLeft, BarChart3, Download, Loader2, Printer, Target, Calculator } from 'lucide-react';
import { apiFetch } from '../lib/api';
import { useAuth } from '../stores/authStore';
import { useOrganization } from '../hooks/useOrganization';
import { formatDate, formatMoney } from '../lib/format';
import { REPORTS, RANGES, rangeDates, reportPath, toCsv, toTable, type RangeKey, type ReportId } from '../lib/reports';

const day = (iso: string) => formatDate(`${iso}T00:00:00`);

function ReportView({ id, onBack }: { id: ReportId; onBack: () => void }) {
  const meta = REPORTS.find((r) => r.id === id)!;
  const orgId = useAuth((s) => s.user?.organizationId);
  const org = useOrganization();
  const orgName = org.data?.name;
  const [rangeKey, setRangeKey] = useState<RangeKey>(meta.range === 'asOf' ? 'this-year' : 'this-month');
  const preset = rangeDates(rangeKey);
  const [custom, setCustom] = useState(preset);
  const { start, end } = rangeKey === 'custom' ? custom : preset;

  const q = useQuery({
    queryKey: ['report', orgId, id, start, end],
    queryFn: () => apiFetch<unknown>(reportPath(orgId!, id, start, end)),
    enabled: !!orgId && !!start && !!end,
  });
  const table = useMemo(() => (q.data ? toTable(id, q.data) : null), [id, q.data]);

  const subtitle =
    meta.range === 'period' ? `${day(start)} to ${day(end)}` : meta.range === 'asOf' ? `As of ${day(end)}` : `As of ${formatDate(new Date())}`;

  const download = () => {
    if (!table) return;
    const blob = new Blob([toCsv(table, `${orgName ?? ''} ${meta.name}`.trim(), subtitle)], { type: 'text/csv' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `${meta.id}-${end}.csv`;
    a.click();
    URL.revokeObjectURL(a.href);
  };

  const cell = (v: string | number | null, numeric: boolean) => (v == null ? '' : numeric && typeof v === 'number' ? formatMoney(v) : v);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3 print:hidden">
        <button className="btn-secondary" onClick={onBack}>
          <ArrowLeft className="w-4 h-4 mr-2" />
          All reports
        </button>
        <div className="flex flex-wrap items-center gap-2">
          {meta.range !== 'none' && (
            <select className="input w-auto" value={rangeKey} onChange={(e) => setRangeKey(e.target.value as RangeKey)} aria-label="Dates">
              {RANGES.map((r) => (
                <option key={r.id} value={r.id}>
                  {meta.range === 'asOf' && r.id !== 'custom' ? (r.id === 'this-year' ? 'Today' : `End of ${r.name.toLowerCase()}`) : r.name}
                </option>
              ))}
            </select>
          )}
          {rangeKey === 'custom' && meta.range !== 'none' && (
            <>
              {meta.range === 'period' && (
                <input type="date" className="input w-auto" value={custom.start} onChange={(e) => setCustom({ ...custom, start: e.target.value })} aria-label="From" />
              )}
              <input type="date" className="input w-auto" value={custom.end} onChange={(e) => setCustom({ ...custom, end: e.target.value })} aria-label={meta.range === 'period' ? 'To' : 'As of'} />
            </>
          )}
          <button className="btn-secondary" onClick={download} disabled={!table}>
            <Download className="w-4 h-4 mr-2" />
            CSV
          </button>
          <button className="btn-secondary" onClick={() => window.print()} disabled={!table}>
            <Printer className="w-4 h-4 mr-2" />
            Print or PDF
          </button>
        </div>
      </div>

      <div className="card">
        <div className="card-body">
          <div className="text-center mb-6">
            {orgName && <p className="text-sm text-gray-500">{orgName}</p>}
            <h1 className="text-xl font-bold text-gray-900">{meta.name}</h1>
            <p className="text-sm text-gray-500">{subtitle}</p>
          </div>
          {q.isLoading && (
            <div className="py-8 text-center text-gray-400">
              <Loader2 className="w-5 h-5 animate-spin inline mr-2" />
              Loading…
            </div>
          )}
          {q.isError && <p className="py-8 text-center text-red-600">{(q.error as Error).message || 'The report could not be loaded.'}</p>}
          {table && table.rows.length === 0 && <p className="py-8 text-center text-gray-500">Nothing to show for these dates yet.</p>}
          {table && table.rows.length > 0 && (
            <div className="table-container">
              <table className="table">
                {table.columns.some(Boolean) && (
                  <thead>
                    <tr>
                      {table.columns.map((c, i) => (
                        <th key={i} className={table.numeric[i] ? 'text-right' : ''}>
                          {c}
                        </th>
                      ))}
                    </tr>
                  </thead>
                )}
                <tbody>
                  {table.rows.map((r, k) => (
                    <tr key={k} className={clsx(r.bold && 'font-semibold', r.rule && 'border-t-2 border-gray-300')}>
                      {r.cells.map((c, i) => (
                        <td
                          key={i}
                          className={clsx(table.numeric[i] && 'text-right font-mono tabular-nums')}
                          style={i === 0 && r.level ? { paddingLeft: `${16 + r.level * 20}px` } : undefined}
                        >
                          {cell(c, table.numeric[i])}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

export function Reports() {
  const [open, setOpen] = useState<ReportId>();
  if (open) return <ReportView id={open} onBack={() => setOpen(undefined)} />;

  const groups = [...new Set(REPORTS.map((r) => r.group))];
  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-gray-900">Reports</h1>
        <p className="text-gray-500 mt-1">Pick a report, choose the dates, then download it or print it to PDF</p>
      </div>
      {groups.map((g) => (
        <div key={g}>
          <h2 className="text-lg font-semibold text-gray-900 mb-4">{g}</h2>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            {REPORTS.filter((r) => r.group === g).map((r) => (
              <button key={r.id} className="card text-left hover:shadow-md transition-shadow" onClick={() => setOpen(r.id)}>
                <div className="card-body">
                  <div className="w-10 h-10 bg-primary-100 rounded-lg flex items-center justify-center">
                    <BarChart3 className="w-5 h-5 text-primary-600" />
                  </div>
                  <h3 className="mt-4 font-semibold text-gray-900">{r.name}</h3>
                  <p className="text-sm text-gray-500 mt-1">{r.description}</p>
                </div>
              </button>
            ))}
          </div>
        </div>
      ))}
      <div>
        <h2 className="text-lg font-semibold text-gray-900 mb-4">Planning and tax</h2>
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          <Link to="/budgets" className="card hover:shadow-md transition-shadow">
            <div className="card-body">
              <div className="w-10 h-10 bg-primary-100 rounded-lg flex items-center justify-center">
                <Target className="w-5 h-5 text-primary-600" />
              </div>
              <h3 className="mt-4 font-semibold text-gray-900">Budget vs Actual</h3>
              <p className="text-sm text-gray-500 mt-1">Each budget line against what was actually spent</p>
            </div>
          </Link>
          <Link to="/tax-classification" className="card hover:shadow-md transition-shadow">
            <div className="card-body">
              <div className="w-10 h-10 bg-primary-100 rounded-lg flex items-center justify-center">
                <Calculator className="w-5 h-5 text-primary-600" />
              </div>
              <h3 className="mt-4 font-semibold text-gray-900">Tax Classification</h3>
              <p className="text-sm text-gray-500 mt-1">How each transaction is treated for tax</p>
            </div>
          </Link>
        </div>
      </div>
    </div>
  );
}
