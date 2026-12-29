import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ArrowLeft, Save, Loader2 } from 'lucide-react';
import { LineItemGrid, blankLine, lineAmount } from '../components/ui';
import type { LineItem } from '../components/ui';
import { formatMoney } from '../lib/format';
import { useOrgList } from '../hooks/useOrgList';
import { useInventoryItems } from '../hooks/useInventory';
import { useCreateEstimate, useQuoteDefaults } from '../hooks/useEstimates';

type CustomerOption = { id: string; name: string };

const isoDay = (d: Date) => d.toISOString().split('T')[0];
const plusDays = (day: string, n: number) => {
  const d = new Date(`${day}T12:00:00`);
  d.setDate(d.getDate() + n);
  return isoDay(d);
};

export function NewQuote() {
  const navigate = useNavigate();
  const { data: customerData } = useOrgList<CustomerOption>('customers');
  const customers = customerData?.items ?? [];
  const { data: inventory } = useInventoryItems();
  const itemOptions = (inventory ?? []).map((i) => i.name);
  const { data: defaults } = useQuoteDefaults();
  const create = useCreateEstimate();

  const today = isoDay(new Date());
  const [customerId, setCustomerId] = useState('');
  const [estimateDate, setEstimateDate] = useState(today);
  const [expiryDate, setExpiryDate] = useState('');
  const [subject, setSubject] = useState('');
  const [termStart, setTermStart] = useState('');
  const [termEnd, setTermEnd] = useState('');
  const [notes, setNotes] = useState<string | null>(null);
  const [terms, setTerms] = useState<string | null>(null);
  const [taxRate, setTaxRate] = useState(0);
  const [lines, setLines] = useState<LineItem[]>([
    { ...blankLine(), item: 'SynergyDB production license', description: 'Licensed units (vCPUs), 12 months', qty: 4, rate: 1000 },
  ]);

  useEffect(() => {
    if (!defaults) return;
    setExpiryDate((v) => v || plusDays(estimateDate, defaults.validDays));
    setNotes((v) => (v === null ? defaults.notes : v));
    setTerms((v) => (v === null ? defaults.terms : v));
    setLines((ls) => ls.map((l, i) => (i === 0 && l.rate === 1000 ? { ...l, rate: defaults.unitPrice } : l)));
  }, [defaults, estimateDate]);

  useEffect(() => {
    if (termStart && !termEnd) {
      const d = new Date(`${termStart}T12:00:00`);
      d.setFullYear(d.getFullYear() + 1);
      d.setDate(d.getDate() - 1);
      setTermEnd(isoDay(d));
    }
  }, [termStart, termEnd]);

  const subtotal = useMemo(() => lines.reduce((s, l) => s + lineAmount(l), 0), [lines]);
  const tax = Math.round(subtotal * taxRate) / 100;
  const total = subtotal + tax;

  const payloadLines = lines
    .filter((l) => l.item || l.description || l.rate !== 0)
    .map((l) => ({
      description: [l.item, l.description].filter(Boolean).join(' — ') || 'Item',
      quantity: l.qty,
      unitPrice: l.rate,
    }));

  const canSave = !!customerId && !!expiryDate && payloadLines.length > 0 && total >= 0 && !create.isPending;

  const save = () => {
    if (!canSave) return;
    create.mutate(
      {
        customerId,
        subject: subject || undefined,
        description: termStart && termEnd ? `${termStart} to ${termEnd}` : undefined,
        estimateDate,
        expiryDate,
        notes: notes ?? undefined,
        terms: terms ?? undefined,
        taxRate: taxRate || undefined,
        lineItems: payloadLines,
      },
      { onSuccess: (q) => navigate(`/quotes/${q.id}/print`) },
    );
  };

  return (
    <div className="max-w-5xl mx-auto">
      <div className="flex items-center justify-between mb-4">
        <div className="flex items-center gap-3">
          <button onClick={() => navigate('/quotes')} className="p-2 rounded-lg hover:bg-gray-100" aria-label="Back">
            <ArrowLeft className="w-5 h-5 text-gray-600" />
          </button>
          <div>
            <h1 className="text-2xl font-bold text-gray-900 tracking-tight">Quote</h1>
            <p className="text-sm text-gray-500">New</p>
          </div>
        </div>
        <div className="text-right">
          <p className="text-xs text-gray-500 uppercase tracking-wider">Annual total</p>
          <p className="text-2xl font-bold text-gray-900 tabular-nums">{formatMoney(total)}</p>
        </div>
      </div>

      <div className="bg-white border border-gray-200 rounded-xl">
        <div className="p-6 grid grid-cols-1 md:grid-cols-2 gap-6 border-b border-gray-200">
          <div>
            <label className="label">Customer</label>
            <select className="input" value={customerId} onChange={(e) => setCustomerId(e.target.value)}>
              <option value="">Select a customer…</option>
              {customers.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
            <label className="label mt-4">Deployment / edition</label>
            <input
              className="input"
              value={subject}
              placeholder="e.g. AWS, 3-node cluster, production"
              onChange={(e) => setSubject(e.target.value)}
            />
          </div>
          <div className="grid grid-cols-2 gap-4">
            <div>
              <label className="label">Quote date</label>
              <input
                type="date"
                className="input"
                value={estimateDate}
                onChange={(e) => {
                  setEstimateDate(e.target.value);
                  if (defaults && e.target.value) setExpiryDate(plusDays(e.target.value, defaults.validDays));
                }}
              />
            </div>
            <div>
              <label className="label">Valid through</label>
              <input type="date" className="input" value={expiryDate} onChange={(e) => setExpiryDate(e.target.value)} />
            </div>
            <div>
              <label className="label">Term start</label>
              <input type="date" className="input" value={termStart} onChange={(e) => setTermStart(e.target.value)} />
            </div>
            <div>
              <label className="label">Term end</label>
              <input type="date" className="input" value={termEnd} onChange={(e) => setTermEnd(e.target.value)} />
            </div>
          </div>
        </div>

        <div className="p-6 border-b border-gray-200">
          <LineItemGrid lines={lines} onChange={setLines} itemOptions={itemOptions} />
          <p className="text-xs text-gray-500 mt-2">
            Qty is the number of licensed units (vCPUs, minimum four per instance). Add a line with a negative rate for an approved discount.
          </p>
        </div>

        <div className="p-6 grid grid-cols-1 md:grid-cols-2 gap-6 border-b border-gray-200">
          <div>
            <label className="label">Pricing and scope</label>
            <textarea className="input min-h-[9rem]" value={notes ?? ''} onChange={(e) => setNotes(e.target.value)} />
            <label className="label mt-4">Commercial terms</label>
            <textarea className="input min-h-[9rem]" value={terms ?? ''} onChange={(e) => setTerms(e.target.value)} />
          </div>
          <div className="md:justify-self-end w-full md:max-w-xs">
            <div className="space-y-2 text-sm">
              <div className="flex justify-between">
                <span className="text-gray-500">Subtotal</span>
                <span className="tabular-nums text-gray-900">{formatMoney(subtotal)}</span>
              </div>
              <div className="flex justify-between items-center gap-2">
                <span className="text-gray-500">Tax %</span>
                <input
                  type="number"
                  min="0"
                  max="100"
                  step="0.01"
                  className="input w-24 text-right"
                  value={taxRate}
                  onChange={(e) => setTaxRate(Math.max(0, parseFloat(e.target.value) || 0))}
                />
              </div>
              <div className="flex justify-between">
                <span className="text-gray-500">Tax</span>
                <span className="tabular-nums text-gray-900">{formatMoney(tax)}</span>
              </div>
              <div className="flex justify-between pt-2 border-t border-gray-200">
                <span className="font-semibold text-gray-900">Annual license total</span>
                <span className="tabular-nums font-bold text-gray-900 text-lg">{formatMoney(total)}</span>
              </div>
            </div>
          </div>
        </div>
      </div>

      {create.isError && (
        <p className="text-sm text-red-600 mt-3">{(create.error as Error)?.message || 'Could not save the quote.'}</p>
      )}

      <div className="sticky bottom-0 mt-4 flex items-center justify-end gap-2 bg-white border border-gray-200 rounded-xl px-4 py-3 shadow-sm">
        <button className="btn-secondary" onClick={() => navigate('/quotes')}>
          Cancel
        </button>
        <button className="btn-primary" onClick={save} disabled={!canSave}>
          {create.isPending ? (
            <>
              <Loader2 className="w-4 h-4 mr-2 animate-spin" />
              Saving…
            </>
          ) : (
            <>
              <Save className="w-4 h-4 mr-2" />
              Save quote
            </>
          )}
        </button>
      </div>
    </div>
  );
}
