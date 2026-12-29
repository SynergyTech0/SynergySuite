import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Plus, Printer, FileCheck, CheckCircle, XCircle, Trash2, Loader2, Settings2, X } from 'lucide-react';
import { PageHeader, Card, Toolbar, DataTable, StatusPill } from '../components/ui';
import type { Column } from '../components/ui';
import { formatMoney, formatDate } from '../lib/format';
import {
  useEstimates,
  useSetEstimateStatus,
  useConvertEstimate,
  useDeleteEstimate,
  useQuoteDefaults,
  useSaveQuoteDefaults,
} from '../hooks/useEstimates';
import type { ApiEstimate, QuoteDefaults } from '../hooks/useEstimates';

const num = (v: string | number | undefined): number => (typeof v === 'number' ? v : parseFloat(v || '0') || 0);

function DefaultsEditor({ onClose }: { onClose: () => void }) {
  const { data } = useQuoteDefaults();
  const save = useSaveQuoteDefaults();
  const [form, setForm] = useState<QuoteDefaults | null>(null);

  useEffect(() => {
    if (data && !form) setForm(data);
  }, [data, form]);

  if (!form) {
    return (
      <div className="p-6 text-sm text-gray-400">
        <Loader2 className="w-4 h-4 animate-spin inline mr-2" />
        Loading…
      </div>
    );
  }

  const set = <K extends keyof QuoteDefaults>(k: K, v: QuoteDefaults[K]) => setForm({ ...form, [k]: v });

  return (
    <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50">
      <div className="bg-white rounded-xl shadow-xl w-full max-w-3xl mx-4 max-h-[90vh] overflow-y-auto">
        <div className="flex items-center justify-between p-4 border-b">
          <h2 className="text-lg font-semibold">Quote wording and terms</h2>
          <button onClick={onClose} className="p-1 hover:bg-gray-100 rounded" aria-label="Close">
            <X className="w-5 h-5" />
          </button>
        </div>
        <div className="p-4 space-y-4">
          <div className="grid grid-cols-3 gap-4">
            <div>
              <label className="label">Quote valid for (days)</label>
              <input type="number" min="1" className="input" value={form.validDays} onChange={(e) => set('validDays', parseInt(e.target.value, 10) || 1)} />
            </div>
            <div>
              <label className="label">Invoice due (days)</label>
              <input type="number" min="0" className="input" value={form.netDays} onChange={(e) => set('netDays', Math.max(0, parseInt(e.target.value, 10) || 0))} />
            </div>
            <div>
              <label className="label">Rate per unit per year</label>
              <input type="number" min="0" className="input" value={form.unitPrice} onChange={(e) => set('unitPrice', Math.max(0, parseFloat(e.target.value) || 0))} />
            </div>
          </div>
          <div>
            <label className="label">Pricing and scope</label>
            <textarea className="input min-h-[8rem]" value={form.notes} onChange={(e) => set('notes', e.target.value)} />
          </div>
          <div>
            <label className="label">Commercial terms</label>
            <textarea className="input min-h-[8rem]" value={form.terms} onChange={(e) => set('terms', e.target.value)} />
          </div>
          <div className="grid grid-cols-3 gap-4">
            <div>
              <label className="label">Letterhead phone</label>
              <input className="input" value={form.phone} onChange={(e) => set('phone', e.target.value)} />
            </div>
            <div>
              <label className="label">Letterhead email</label>
              <input className="input" value={form.email} onChange={(e) => set('email', e.target.value)} />
            </div>
            <div>
              <label className="label">Website</label>
              <input className="input" value={form.website} onChange={(e) => set('website', e.target.value)} />
            </div>
          </div>
          <div>
            <label className="label">Footer line</label>
            <input className="input" value={form.footer} onChange={(e) => set('footer', e.target.value)} />
          </div>
          <div>
            <label className="label">Logo</label>
            <div className="flex items-center gap-3">
              {form.logoUrl && <img src={form.logoUrl} alt="" className="h-10 w-auto" />}
              <input
                type="file"
                accept="image/png,image/jpeg"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (!file) return;
                  const reader = new FileReader();
                  reader.onload = () => set('logoUrl', String(reader.result || ''));
                  reader.readAsDataURL(file);
                }}
              />
              {form.logoUrl && (
                <button className="btn-secondary text-xs py-1 px-2" onClick={() => set('logoUrl', '')}>
                  Remove
                </button>
              )}
            </div>
            <p className="text-xs text-gray-500 mt-1">PNG or JPEG under 60 KB.</p>
          </div>
          <p className="text-xs text-gray-500">Changes apply to new quotes. Quotes already saved keep their own wording.</p>
          {save.isError && <p className="text-sm text-red-600">{(save.error as Error)?.message || 'Could not save.'}</p>}
        </div>
        <div className="p-4 border-t bg-gray-50 rounded-b-xl flex gap-2">
          <button className="flex-1 btn-primary" disabled={save.isPending} onClick={() => save.mutate(form, { onSuccess: onClose })}>
            {save.isPending ? 'Saving…' : 'Save'}
          </button>
          <button className="flex-1 btn-secondary" onClick={onClose}>
            Cancel
          </button>
        </div>
      </div>
    </div>
  );
}

export function Quotes() {
  const navigate = useNavigate();
  const [status, setStatus] = useState('ALL');
  const [search, setSearch] = useState('');
  const [editing, setEditing] = useState(false);
  const [msg, setMsg] = useState('');
  const { data, isLoading, isError, error } = useEstimates(status);
  const setStatusMut = useSetEstimateStatus();
  const convert = useConvertEstimate();
  const remove = useDeleteEstimate();

  const quotes = (data ?? []).filter((q) => {
    const s = search.trim().toLowerCase();
    return !s || q.estimateNumber.toLowerCase().includes(s) || (q.customer?.name ?? '').toLowerCase().includes(s);
  });

  const fail = (e: unknown) => setMsg((e as Error)?.message || 'Something went wrong.');

  const accept = (q: ApiEstimate) => {
    const who = window.prompt(`Who accepted ${q.estimateNumber}? (name and title)`, '');
    if (who === null) return;
    setStatusMut.mutate({ id: q.id, status: 'ACCEPTED', acceptedBy: who || undefined }, { onError: fail });
  };

  const toInvoice = (q: ApiEstimate) => {
    if (!window.confirm(`Create a draft invoice from ${q.estimateNumber}? Nothing is sent to the customer.`)) return;
    convert.mutate(
      { id: q.id },
      {
        onSuccess: (inv) => setMsg(`Draft invoice ${inv.invoiceNumber} created from ${q.estimateNumber}. Open Invoices to send it or collect online.`),
        onError: fail,
      },
    );
  };

  const columns: Column<ApiEstimate>[] = [
    { key: 'no', header: 'Quote #', render: (r) => <span className="font-medium text-primary-600">{r.estimateNumber}</span> },
    { key: 'customer', header: 'Customer', render: (r) => <span className="font-medium text-gray-900">{r.customer?.name ?? '—'}</span> },
    { key: 'date', header: 'Date', render: (r) => <span className="text-gray-500">{formatDate(r.estimateDate)}</span> },
    { key: 'valid', header: 'Valid through', render: (r) => <span className="text-gray-500">{formatDate(r.expiryDate)}</span> },
    { key: 'total', header: 'Total', align: 'right', render: (r) => <span className="tabular-nums">{formatMoney(num(r.total))}</span> },
    { key: 'status', header: 'Status', render: (r) => <StatusPill status={r.status} /> },
    {
      key: 'actions',
      header: '',
      align: 'right',
      render: (r) => {
        const open = !['CONVERTED', 'REJECTED', 'EXPIRED'].includes(r.status);
        return (
          <div className="flex items-center justify-end gap-1">
            <button className="btn-secondary text-xs py-1 px-2" title="Letterhead copy to print or save as PDF" onClick={() => navigate(`/quotes/${r.id}/print`)}>
              <Printer className="w-3 h-3" />
            </button>
            {open && r.status === 'DRAFT' && (
              <button className="btn-secondary text-xs py-1 px-2" onClick={() => setStatusMut.mutate({ id: r.id, status: 'SENT' }, { onError: fail })}>
                Mark sent
              </button>
            )}
            {open && r.status !== 'ACCEPTED' && (
              <button className="btn-secondary text-xs py-1 px-2" title="Customer accepted" onClick={() => accept(r)}>
                <CheckCircle className="w-3 h-3" />
              </button>
            )}
            {open && (
              <button className="btn-secondary text-xs py-1 px-2" title="Customer declined" onClick={() => setStatusMut.mutate({ id: r.id, status: 'REJECTED' }, { onError: fail })}>
                <XCircle className="w-3 h-3" />
              </button>
            )}
            {open && (
              <button className="btn-primary text-xs py-1 px-2" disabled={convert.isPending} onClick={() => toInvoice(r)}>
                <FileCheck className="w-3 h-3 mr-1" />
                Invoice
              </button>
            )}
            {r.status !== 'CONVERTED' && (
              <button
                className="btn-secondary text-xs py-1 px-2"
                title="Delete quote"
                onClick={() => window.confirm(`Delete ${r.estimateNumber}?`) && remove.mutate(r.id, { onError: fail })}
              >
                <Trash2 className="w-3 h-3" />
              </button>
            )}
          </div>
        );
      },
    },
  ];

  return (
    <div>
      <PageHeader
        title="Quotes"
        subtitle="Quotations on company letterhead; an accepted quote becomes a draft invoice"
        actions={
          <div className="flex gap-2">
            <button className="btn-secondary" onClick={() => setEditing(true)}>
              <Settings2 className="w-4 h-4 mr-2" />
              Wording and terms
            </button>
            <button className="btn-primary" onClick={() => navigate('/quotes/new')}>
              <Plus className="w-4 h-4 mr-2" />
              New quote
            </button>
          </div>
        }
      />

      {msg && (
        <div className="mb-4 text-sm text-gray-700 bg-primary-50 border border-primary-100 rounded-lg px-4 py-2 flex justify-between">
          <span>{msg}</span>
          <button onClick={() => setMsg('')} aria-label="Dismiss">
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      <Card>
        <Toolbar search={search} onSearch={setSearch} placeholder="Search quotes…">
          <select
            value={status}
            onChange={(e) => setStatus(e.target.value)}
            className="px-3 py-2 text-sm rounded-lg border border-gray-300 bg-white focus:outline-none focus:ring-1 focus:ring-primary-500"
          >
            <option value="ALL">All statuses</option>
            <option value="DRAFT">Draft</option>
            <option value="SENT">Sent</option>
            <option value="ACCEPTED">Accepted</option>
            <option value="REJECTED">Declined</option>
            <option value="CONVERTED">Invoiced</option>
          </select>
        </Toolbar>
        {isLoading ? (
          <div className="px-4 py-12 text-center text-sm text-gray-400">
            <Loader2 className="w-5 h-5 animate-spin inline mr-2" />
            Loading quotes…
          </div>
        ) : isError ? (
          <div className="px-4 py-12 text-center text-sm text-red-500">{(error as Error)?.message || 'Failed to load quotes.'}</div>
        ) : (
          <DataTable columns={columns} rows={quotes} rowKey={(r) => r.id} emptyMessage="No quotes yet. Create your first quote." />
        )}
      </Card>

      {editing && <DefaultsEditor onClose={() => setEditing(false)} />}
    </div>
  );
}
