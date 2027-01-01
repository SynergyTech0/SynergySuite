import { useState } from 'react';
import { ExternalLink } from 'lucide-react';
import type { ReturnRow } from '../../hooks/useYearEnd';
import { formatDate, formatMoney } from '../../lib/format';
import { FilingPanel } from '../filings/FilingPanel';
import { Gaps } from '../filings/parts';
import { StatusPill, type PillVariant } from '../ui';

const STATE: Record<ReturnRow['state'], [string, PillVariant]> = {
  waiting: ['Waiting on answers', 'warning'],
  draft: ['Waiting on answers', 'warning'],
  ready: ['Ready to review', 'success'],
  approved: ['Approved, not sent', 'info'],
  sent: ['Sent', 'info'],
  accepted: ['Accepted', 'success'],
  rejected: ['Rejected', 'danger'],
};
const PAY_ONLINE: Record<string, number> = { 944: 2_500_00, 941: 2_500_00, 940: 500_00 };

export function ReturnCard({ row, year, officialUrl }: { row: ReturnRow; year: number; officialUrl: (form: string, quarter: number) => string }) {
  const [open, setOpen] = useState(false);
  const [all, setAll] = useState(false);
  const [label, variant] = STATE[row.state];
  const gaps = all ? row.gaps : row.gaps.slice(0, 5);
  return (
    <li className="bg-white border border-gray-200 rounded-xl p-5">
      <div className="flex items-start justify-between gap-4 flex-wrap">
        <div>
          <h3 className="font-semibold text-gray-900">{row.title}</h3>
          <p className="text-sm text-gray-500">
            Due {formatDate(row.due)}
            {row.owedCents !== null && `. ${formatMoney(row.owedCents, { cents: true })} still to pay`}
          </p>
        </div>
        <StatusPill status={row.state} label={label} variant={variant} />
      </div>
      {row.note && <p className="mt-2 text-sm text-gray-600">{row.note}</p>}
      {row.owedCents !== null && row.owedCents > (PAY_ONLINE[row.form] ?? Infinity) && (
        <p className="mt-2 text-sm text-gray-600">The IRS wants an amount this size paid online, through EFTPS or its business tax account, not by check.</p>
      )}
      {row.gaps.length > 0 && (
        <div className="mt-3">
          <Gaps gaps={gaps} />
          {row.gaps.length > 5 && (
            <button className="mt-1 text-sm text-primary-700 hover:underline" onClick={() => setAll(!all)}>
              {all ? 'Show fewer' : `Show all ${row.gaps.length}`}
            </button>
          )}
        </div>
      )}
      <div className="mt-3 flex items-center gap-4">
        {row.official && (
          <a className="inline-flex items-center text-sm text-primary-700 hover:underline" href={officialUrl(row.form, row.quarter)} target="_blank" rel="noreferrer">
            <ExternalLink className="w-4 h-4 mr-1" />
            {row.state === 'waiting' ? 'See the form so far' : 'Open the filled form'}
          </a>
        )}
        {row.form !== 'CD-405' && (
          <button className="text-sm text-primary-700 hover:underline" aria-expanded={open} onClick={() => setOpen(!open)}>
            {open ? 'Close' : row.state === 'ready' ? 'Review and approve' : 'Filing steps'}
          </button>
        )}
      </div>
      {open && row.form !== 'CD-405' && (
        <div className="mt-4">
          <FilingPanel form={row.form} year={year} quarter={row.quarter} />
        </div>
      )}
    </li>
  );
}
