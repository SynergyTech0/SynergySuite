import { useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Plus, Search, Eye, Send, CheckCircle, XCircle, RotateCcw, Loader2 } from 'lucide-react';
import clsx from 'clsx';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useJournals, journalKind } from '../hooks/useJournals';
import { JournalForm } from '../components/forms/JournalForm';
import { JournalView } from '../components/forms/JournalView';
import { apiFetch } from '../lib/api';
import { useAuth } from '../stores/authStore';
import { formatMoney, formatDate } from '../lib/format';

export function JournalEntries() {
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState('ALL');
  const journalsQ = useJournals({ search: searchQuery.trim() || undefined, status: statusFilter, take: 200 });
  const journalEntries = journalsQ.data?.items ?? [];
  const [searchParams] = useSearchParams();
  const [creating, setCreating] = useState(searchParams.get('new') === '1');
  const [viewing, setViewing] = useState<string>();
  const orgId = useAuth((s) => s.user?.organizationId);
  const qc = useQueryClient();
  const act = useMutation({
    mutationFn: ({ id, action, body }: { id: string; action: 'post' | 'reverse'; body: object }) =>
      apiFetch(`/organizations/${orgId}/journals/${id}/${action}`, { method: 'POST', body: JSON.stringify(body) }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['journals', orgId] }),
    onError: (e) => window.alert((e as Error).message),
  });
  const reverse = (id: string, number: string) => {
    const date = window.prompt(`Reverse ${number} on which date? (YYYY-MM-DD)`, new Date().toISOString().slice(0, 10));
    if (date) act.mutate({ id, action: 'reverse', body: { reversalDate: date } });
  };

  const getStatusBadge = (status: string) => {
    switch (status) {
      case 'POSTED':
        return <span className="badge-success"><CheckCircle className="w-3 h-3 mr-1" />Posted</span>;
      case 'DRAFT':
        return <span className="badge-warning">Draft</span>;
      case 'VOIDED':
        return <span className="badge-danger"><XCircle className="w-3 h-3 mr-1" />Voided</span>;
      case 'REVERSED':
        return <span className="badge bg-orange-100 text-orange-800"><RotateCcw className="w-3 h-3 mr-1" />Reversed</span>;
      case 'PENDING_APPROVAL':
        return <span className="badge-warning">Pending approval</span>;
      case 'APPROVED':
        return <span className="badge-info">Approved</span>;
      default:
        return <span className="badge">{status}</span>;
    }
  };

  const getTypeBadge = (type: string) => {
    const colors: Record<string, string> = {
      GENERAL: 'bg-blue-100 text-blue-800',
      ADJUSTING: 'bg-purple-100 text-purple-800',
      CLOSING: 'bg-gray-100 text-gray-800',
      REVERSING: 'bg-orange-100 text-orange-800',
    };
    return <span className={clsx('badge', colors[type] || 'bg-gray-100 text-gray-800')}>{type}</span>;
  };

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold text-gray-900">Journal Entries</h1>
          <p className="text-gray-500 mt-1">Record and manage general ledger entries</p>
        </div>
        <button className="btn-primary" onClick={() => setCreating(true)}>
          <Plus className="w-4 h-4 mr-2" />
          New Entry
        </button>
      </div>
      {creating && <JournalForm onClose={() => setCreating(false)} />}
      {viewing && <JournalView id={viewing} onClose={() => setViewing(undefined)} />}

      <div className="card">
        <div className="card-header">
          <div className="flex flex-col sm:flex-row sm:items-center gap-4">
            <div className="relative flex-1 max-w-xs">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-gray-400" />
              <input
                type="text"
                placeholder="Search entries..."
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                className="input pl-9"
              />
            </div>
            <div className="flex gap-2">
              {['ALL', 'POSTED', 'DRAFT'].map((status) => (
                <button
                  key={status}
                  onClick={() => setStatusFilter(status)}
                  className={clsx(
                    'px-3 py-1.5 text-sm rounded-lg transition-colors',
                    statusFilter === status
                      ? 'bg-primary-100 text-primary-700 font-medium'
                      : 'bg-gray-100 text-gray-600 hover:bg-gray-200'
                  )}
                >
                  {status === 'ALL' ? 'All' : status.charAt(0) + status.slice(1).toLowerCase()}
                </button>
              ))}
            </div>
          </div>
        </div>
        <div className="table-container">
          <table className="table">
            <thead>
              <tr>
                <th>Entry #</th>
                <th>Date</th>
                <th>Description</th>
                <th>Type</th>
                <th className="text-right">Debit</th>
                <th className="text-right">Credit</th>
                <th>Status</th>
                <th>Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-200">
              {journalsQ.isLoading && (
                <tr>
                  <td colSpan={8} className="text-center text-gray-400 py-8">
                    <Loader2 className="w-5 h-5 animate-spin inline mr-2" />
                    Loading…
                  </td>
                </tr>
              )}
              {journalsQ.isError && (
                <tr>
                  <td colSpan={8} className="text-center text-red-600 py-8">
                    {(journalsQ.error as Error).message || 'Journal entries could not be loaded.'}
                  </td>
                </tr>
              )}
              {journalsQ.isSuccess && journalEntries.length === 0 && (
                <tr>
                  <td colSpan={8} className="text-center text-gray-500 py-8">
                    {searchQuery || statusFilter !== 'ALL' ? 'No entries match your filter.' : 'No journal entries yet.'}
                  </td>
                </tr>
              )}
              {journalEntries.map((entry) => (
                <tr key={entry.id}>
                  <td className="font-mono text-primary-600">{entry.entryNumber ?? entry.journalNumber}</td>
                  <td className="text-gray-500">{formatDate(entry.journalDate)}</td>
                  <td>{entry.description || '-'}</td>
                  <td>{getTypeBadge(journalKind(entry))}</td>
                  <td className="text-right font-mono">{formatMoney(entry.totalDebit)}</td>
                  <td className="text-right font-mono">{formatMoney(entry.totalCredit)}</td>
                  <td>{getStatusBadge(entry.status)}</td>
                  <td>
                    <div className="flex items-center gap-1">
                      <button className="p-1.5 hover:bg-gray-100 rounded-lg" title="View" onClick={() => setViewing(entry.id)}>
                        <Eye className="w-4 h-4 text-gray-400" />
                      </button>
                      {entry.status === 'DRAFT' && (
                        <button
                          className="p-1.5 hover:bg-gray-100 rounded-lg"
                          title="Post to the ledger"
                          disabled={act.isPending}
                          onClick={() => act.mutate({ id: entry.id, action: 'post', body: {} })}
                        >
                          <Send className="w-4 h-4 text-gray-400" />
                        </button>
                      )}
                      {entry.status === 'POSTED' && (
                        <button
                          className="p-1.5 hover:bg-gray-100 rounded-lg"
                          title="Reverse"
                          disabled={act.isPending}
                          onClick={() => reverse(entry.id, entry.entryNumber ?? entry.journalNumber)}
                        >
                          <RotateCcw className="w-4 h-4 text-gray-400" />
                        </button>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
