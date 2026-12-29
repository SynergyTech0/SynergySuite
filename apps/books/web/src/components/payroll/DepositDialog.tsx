import { Download, X } from 'lucide-react';
import { usePayroll, usePayrollAction, type Deposit } from '../../hooks/usePayroll';
import { formatDate } from '../../lib/format';
import { useAuth } from '../../stores/authStore';
import { Gaps, Loading, Problem } from '../filings/parts';
import { money } from './fields';

export function saveText(name: string, text: string) {
  const url = URL.createObjectURL(new Blob([text], { type: 'text/plain' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  URL.revokeObjectURL(url);
}

export function DepositDialog({ runId, onClose }: { runId: string; onClose: () => void }) {
  const isAdmin = useAuth((s) => s.user?.role) === 'ADMIN';
  const q = usePayroll<Deposit>(`runs/${runId}/deposit`);
  const file = usePayrollAction<{ name: string; text: string }>();
  const d = q.data;
  return (
    <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50" role="dialog" aria-modal="true" aria-label="Direct deposit file">
      <div className="bg-white rounded-xl shadow-xl w-full mx-4 max-w-2xl max-h-[90vh] overflow-y-auto">
        <div className="flex items-center justify-between p-4 border-b">
          <h2 className="text-lg font-semibold">Direct deposit file</h2>
          <button type="button" onClick={onClose} className="p-1 hover:bg-gray-100 rounded" aria-label="Close">
            <X className="w-5 h-5" />
          </button>
        </div>
        <div className="p-4 space-y-4">
          {q.isLoading && <Loading />}
          <Problem error={q.error || file.error} />
          {d && (
            <>
              <p className="text-sm text-gray-600">
                Upload this file to your bank’s ACH page to pay everyone on {formatDate(d.payDate)}. Books does not send money itself.
                {d.checks > 0 && ` ${d.checks} paid by check ${d.checks === 1 ? 'is' : 'are'} not in it.`}
              </p>
              <Gaps gaps={d.problems} />
              <table className="min-w-full text-sm">
                <tbody>
                  {d.lines.map((l) => (
                    <tr key={l.personId} className="border-b border-gray-100">
                      <td className="py-2">{l.name}</td>
                      <td className="py-2 text-gray-500">{l.problem || `Account ending ${l.accountLast4}`}</td>
                      <td className="py-2 text-right tabular-nums">{money(l.amountCents)}</td>
                    </tr>
                  ))}
                  <tr className="font-semibold">
                    <td className="py-2">Total</td>
                    <td />
                    <td className="py-2 text-right tabular-nums">{money(d.totalCents)}</td>
                  </tr>
                </tbody>
              </table>
              {isAdmin ? (
                <button className="btn-primary" disabled={d.problems.length > 0 || file.isPending} onClick={() => file.mutate({ path: `runs/${runId}/deposit-file` }, { onSuccess: (f) => saveText(f.name, f.text) })}>
                  <Download className="w-4 h-4 mr-2" /> Download file
                </button>
              ) : (
                <p className="text-sm text-gray-500">An admin can download the file.</p>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}
