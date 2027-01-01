import { useQuery } from '@tanstack/react-query';
import { Loader2, X } from 'lucide-react';
import { apiFetch } from '../../lib/api';
import { useAuth } from '../../stores/authStore';
import { formatDate, formatMoney } from '../../lib/format';
import { num } from '../../hooks/useOrgList';
import { TaxRule } from '../tax/TaxRule';

type Detail = {
  journalNumber: string;
  journalDate: string;
  description?: string | null;
  reference?: string | null;
  status: string;
  lines: { id: string; description?: string | null; debit: string | number; credit: string | number; account?: { id: string; accountNumber: string; name: string } }[];
  reversalOf?: { journalNumber: string } | null;
  reversedBy?: { journalNumber: string } | null;
};

export function JournalView({ id, onClose }: { id: string; onClose: () => void }) {
  const orgId = useAuth((s) => s.user?.organizationId);
  const q = useQuery({
    queryKey: ['journal', orgId, id],
    queryFn: () => apiFetch<Detail>(`/organizations/${orgId}/journals/${id}`),
    enabled: !!orgId,
  });
  const j = q.data;
  const debit = (j?.lines ?? []).reduce((s, l) => s + num(l.debit), 0);
  const credit = (j?.lines ?? []).reduce((s, l) => s + num(l.credit), 0);
  return (
    <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50" role="dialog" aria-modal="true">
      <div className="bg-white rounded-xl shadow-xl w-full max-w-3xl mx-4 max-h-[90vh] flex flex-col">
        <div className="flex items-center justify-between p-4 border-b">
          <h2 className="text-lg font-semibold">{j ? `Journal ${j.journalNumber}` : 'Journal entry'}</h2>
          <button type="button" onClick={onClose} className="p-1 hover:bg-gray-100 rounded" aria-label="Close">
            <X className="w-5 h-5" />
          </button>
        </div>
        <div className="p-4 overflow-y-auto space-y-4">
          {q.isLoading && <Loader2 className="w-5 h-5 animate-spin text-gray-400" />}
          {q.isError && <p className="text-sm text-red-600">{(q.error as Error).message}</p>}
          {j && (
            <>
              <div className="grid grid-cols-3 gap-3 text-sm">
                <div>
                  <p className="text-gray-500">Date</p>
                  <p>{formatDate(j.journalDate)}</p>
                </div>
                <div>
                  <p className="text-gray-500">Reference</p>
                  <p>{j.reference || '-'}</p>
                </div>
                <div>
                  <p className="text-gray-500">Status</p>
                  <p>{j.status.charAt(0) + j.status.slice(1).toLowerCase()}</p>
                </div>
              </div>
              {j.description && <p className="text-sm">{j.description}</p>}
              {j.reversalOf && <p className="text-sm text-gray-500">Reverses {j.reversalOf.journalNumber}</p>}
              {j.reversedBy && <p className="text-sm text-gray-500">Reversed by {j.reversedBy.journalNumber}</p>}
              <table className="table">
                <thead>
                  <tr>
                    <th>Account</th>
                    <th>Description</th>
                    <th className="text-right">Debit</th>
                    <th className="text-right">Credit</th>
                  </tr>
                </thead>
                <tbody>
                  {j.lines.map((l) => (
                    <tr key={l.id}>
                      <td>
                        <p>{l.account ? `${l.account.accountNumber} ${l.account.name}` : '-'}</p>
                        <TaxRule accountIds={[l.account?.id]} subject={l.account?.name ?? 'this line'} journalId={id} />
                      </td>
                      <td className="text-gray-500">{l.description || ''}</td>
                      <td className="text-right font-mono">{num(l.debit) ? formatMoney(num(l.debit)) : ''}</td>
                      <td className="text-right font-mono">{num(l.credit) ? formatMoney(num(l.credit)) : ''}</td>
                    </tr>
                  ))}
                  <tr className="font-medium">
                    <td colSpan={2}>Total</td>
                    <td className="text-right font-mono">{formatMoney(debit)}</td>
                    <td className="text-right font-mono">{formatMoney(credit)}</td>
                  </tr>
                </tbody>
              </table>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
