import { useParams, useNavigate } from 'react-router-dom';
import { ArrowLeft, Printer, Loader2 } from 'lucide-react';
import { formatMoney, formatDate } from '../lib/format';
import { useEstimate, useQuoteDefaults } from '../hooks/useEstimates';
import { useOrganization } from '../hooks/useOrganization';

const num = (v: string | number | undefined): number => (typeof v === 'number' ? v : parseFloat(v || '0') || 0);

function addressLines(a: unknown): string[] {
  if (!a || typeof a !== 'object') return typeof a === 'string' ? [a] : [];
  const o = a as Record<string, string | undefined>;
  const street = o.street || o.line1 || o.address1;
  const line2 = o.line2 || o.address2;
  const city = [o.city, [o.state, o.zipCode || o.postalCode || o.zip].filter(Boolean).join(' ')].filter(Boolean).join(', ');
  return [street, line2, city].filter((s): s is string => !!s);
}

function Paragraphs({ text }: { text?: string | null }) {
  if (!text) return null;
  return (
    <>
      {text.split(/\n{2,}/).map((p, i) => (
        <p key={i} className="mb-2 whitespace-pre-line">
          {p}
        </p>
      ))}
    </>
  );
}

export function QuotePrint() {
  const { id } = useParams();
  const navigate = useNavigate();
  const { data: q, isLoading, isError, error } = useEstimate(id);
  const { data: org } = useOrganization();
  const { data: d } = useQuoteDefaults();

  if (isLoading) {
    return (
      <div className="p-12 text-center text-sm text-gray-400">
        <Loader2 className="w-5 h-5 animate-spin inline mr-2" />
        Loading quote…
      </div>
    );
  }
  if (isError || !q) {
    return <div className="p-12 text-center text-sm text-red-500">{(error as Error)?.message || 'Quote not found.'}</div>;
  }

  const company = org?.legalName || org?.name || '';
  const fromLines = addressLines(org?.address);
  const toLines = addressLines(q.customer?.billingAddress);
  const units = q.lineItems.filter((l) => num(l.unitPrice) > 0).reduce((s, l) => s + num(l.quantity), 0);

  return (
    <div className="quote-print-root bg-gray-100 min-h-screen py-6 print:bg-white print:py-0">
      <style>{`@media print { @page { size: letter; margin: 0.6in; } .no-print { display: none !important; } aside, header, nav { display: none !important; } main { padding: 0 !important; margin: 0 !important; } }`}</style>
      <div className="no-print max-w-[8.5in] mx-auto mb-4 flex justify-between">
        <button className="btn-secondary" onClick={() => navigate('/quotes')}>
          <ArrowLeft className="w-4 h-4 mr-2" />
          Quotes
        </button>
        <button className="btn-primary" onClick={() => window.print()}>
          <Printer className="w-4 h-4 mr-2" />
          Print or save as PDF
        </button>
      </div>

      <div className="max-w-[8.5in] mx-auto bg-white shadow print:shadow-none p-[0.6in] print:p-0 text-[13px] leading-relaxed text-gray-900">
        <div className="flex items-start justify-between border-b-2 border-[#0965D0] pb-4">
          <div className="flex items-center gap-3">
            {d?.logoUrl && <img src={d.logoUrl} alt="" className="h-14 w-auto" />}
            <div>
              <div className="text-lg font-bold">{company}</div>
              {d?.website && <div className="text-gray-600">{d.website}</div>}
            </div>
          </div>
          <div className="text-right text-gray-600 text-xs">
            {fromLines.map((l) => (
              <div key={l}>{l}</div>
            ))}
            {d?.phone && <div>{d.phone}</div>}
            {d?.email && <div>{d.email}</div>}
          </div>
        </div>

        <div className="mt-5 flex items-end justify-between">
          <div>
            <h1 className="text-2xl font-bold tracking-tight">Customer Quotation</h1>
            <div className="text-gray-600">SynergyDB production subscription / {q.currency}</div>
          </div>
          <div className="text-right text-xs">
            <div>
              <span className="text-gray-500">Quote no.</span> <span className="font-semibold">{q.estimateNumber}</span>
            </div>
            <div>
              <span className="text-gray-500">Date</span> {formatDate(q.estimateDate)}
            </div>
            <div>
              <span className="text-gray-500">Valid through</span> {formatDate(q.expiryDate)}
            </div>
          </div>
        </div>

        <div className="mt-5 grid grid-cols-2 gap-6">
          <div>
            <div className="text-xs font-semibold uppercase tracking-wider text-[#0965D0] mb-1">Prepared for</div>
            <div className="font-semibold">{q.customer?.name}</div>
            {toLines.map((l) => (
              <div key={l}>{l}</div>
            ))}
            {q.customer?.email && <div>{q.customer.email}</div>}
            {q.customer?.phone && <div>{q.customer.phone}</div>}
          </div>
          <div>
            <div className="text-xs font-semibold uppercase tracking-wider text-[#0965D0] mb-1">Quotation details</div>
            {q.subject && (
              <div>
                <span className="text-gray-500">Deployment / edition:</span> {q.subject}
              </div>
            )}
            {q.description && (
              <div>
                <span className="text-gray-500">Term:</span> {q.description}
              </div>
            )}
            <div>
              <span className="text-gray-500">Licensed units:</span> {units}
            </div>
          </div>
        </div>

        <table className="w-full mt-6 border-collapse">
          <thead>
            <tr className="bg-[#0965D0] text-white text-xs uppercase tracking-wider">
              <th className="text-left px-2 py-1.5">Description</th>
              <th className="text-right px-2 py-1.5 w-20">Units</th>
              <th className="text-right px-2 py-1.5 w-28">Annual rate</th>
              <th className="text-right px-2 py-1.5 w-32">Annual USD</th>
            </tr>
          </thead>
          <tbody>
            {q.lineItems.map((l) => (
              <tr key={l.id} className="border-b border-gray-200">
                <td className="px-2 py-1.5">{l.description}</td>
                <td className="px-2 py-1.5 text-right tabular-nums">{num(l.quantity)}</td>
                <td className="px-2 py-1.5 text-right tabular-nums">{formatMoney(num(l.unitPrice))}</td>
                <td className="px-2 py-1.5 text-right tabular-nums">{formatMoney(num(l.amount))}</td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            {num(q.tax) > 0 && (
              <>
                <tr>
                  <td colSpan={3} className="px-2 pt-2 text-right text-gray-600">
                    Subtotal
                  </td>
                  <td className="px-2 pt-2 text-right tabular-nums">{formatMoney(num(q.subtotal))}</td>
                </tr>
                <tr>
                  <td colSpan={3} className="px-2 text-right text-gray-600">
                    Tax
                  </td>
                  <td className="px-2 text-right tabular-nums">{formatMoney(num(q.tax))}</td>
                </tr>
              </>
            )}
            <tr>
              <td colSpan={3} className="px-2 pt-2 text-right font-semibold">
                {num(q.tax) > 0 ? 'Annual license total' : 'Annual license total (pre-tax)'}
              </td>
              <td className="px-2 pt-2 text-right tabular-nums font-bold">{formatMoney(num(q.total))}</td>
            </tr>
          </tfoot>
        </table>

        {q.notes && (
          <div className="mt-6">
            <div className="text-xs font-semibold uppercase tracking-wider text-[#0965D0] mb-1">Pricing and scope</div>
            <Paragraphs text={q.notes} />
          </div>
        )}
        {q.terms && (
          <div className="mt-4">
            <div className="text-xs font-semibold uppercase tracking-wider text-[#0965D0] mb-1">Commercial terms</div>
            <Paragraphs text={q.terms} />
          </div>
        )}

        {q.acceptedAt && (
          <div className="mt-4 text-xs text-gray-600">
            Accepted {formatDate(q.acceptedAt)}
            {q.acceptedBy ? ` by ${q.acceptedBy}` : ''}
          </div>
        )}

        <div className="mt-8 pt-3 border-t border-gray-200 text-xs text-gray-500">{d?.footer}</div>
      </div>
    </div>
  );
}
