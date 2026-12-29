import { useMemo, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { FormModal, Field } from '../ui';
import { useBankAccounts } from '../../hooks/useBankAccounts';
import { useAccounts } from '../../hooks/useAccounts';
import { apiFetch } from '../../lib/api';
import { useAuth } from '../../stores/authStore';
import { formatDate, formatMoney } from '../../lib/format';
import { guessColumns, isOfx, parseCsv, parseOfx, rowsFromCsv, type ColumnMap, type StatementRow } from '../../lib/statement';

type Result = { imported: number; duplicates: number; skippedZero: number };
const NEW = '__new__';
const FIELDS: [keyof ColumnMap, string][] = [
  ['date', 'Date'],
  ['description', 'Description'],
  ['amount', 'Amount'],
  ['debit', 'Money out'],
  ['credit', 'Money in'],
  ['reference', 'Reference'],
];

export function ImportStatementForm({ onClose, defaultAccountId }: { onClose: () => void; defaultAccountId?: string }) {
  const orgId = useAuth((s) => s.user?.organizationId);
  const qc = useQueryClient();
  const bankAccounts = useBankAccounts();
  const gl = useAccounts();
  const [accountId, setAccountId] = useState(defaultAccountId ?? '');
  const [newAcct, setNewAcct] = useState({ name: '', accountType: 'CREDIT_CARD', glAccountId: '' });
  const [fileName, setFileName] = useState('');
  const [table, setTable] = useState<string[][] | null>(null);
  const [ofxRows, setOfxRows] = useState<StatementRow[] | null>(null);
  const [map, setMap] = useState<ColumnMap | null>(null);
  const [flip, setFlip] = useState(false);
  const [readError, setReadError] = useState('');
  const [result, setResult] = useState<Result | null>(null);

  const accounts = bankAccounts.data ?? [];
  const chosen = accountId || (accounts.length ? accounts[0].id : NEW);
  const glChoices = (gl.data ?? []).filter(
    (a) => a.isActive !== false && (newAcct.accountType === 'CREDIT_CARD' || newAcct.accountType === 'LINE_OF_CREDIT' ? a.accountType === 'LIABILITY' : a.accountType === 'ASSET'),
  );

  const parsed = useMemo(() => {
    if (ofxRows) return { rows: ofxRows.map((r) => (flip ? { ...r, amount: -r.amount } : r)), problems: 0 };
    if (table && map) return rowsFromCsv(table, map, flip);
    return { rows: [] as StatementRow[], problems: 0 };
  }, [table, map, ofxRows, flip]);

  const totalIn = parsed.rows.filter((r) => r.amount > 0).reduce((s, r) => s + r.amount, 0);
  const totalOut = parsed.rows.filter((r) => r.amount < 0).reduce((s, r) => s - r.amount, 0);

  const onFile = async (file?: File) => {
    setReadError('');
    setResult(null);
    setTable(null);
    setOfxRows(null);
    setMap(null);
    if (!file) return;
    setFileName(file.name);
    const text = await file.text();
    if (isOfx(file.name, text)) {
      const rows = parseOfx(text);
      if (!rows.length) setReadError('No transactions were found in that file.');
      setOfxRows(rows);
      return;
    }
    const t = parseCsv(text);
    if (t.length < 2) {
      setReadError('That file has no rows under the header.');
      return;
    }
    setTable(t);
    setMap(guessColumns(t[0]));
  };

  const save = useMutation({
    mutationFn: async () => {
      let bankAccountId = chosen;
      if (bankAccountId === NEW) {
        const created = await apiFetch<{ id: string }>(`/organizations/${orgId}/bank-accounts`, {
          method: 'POST',
          body: JSON.stringify({ name: newAcct.name.trim(), accountType: newAcct.accountType, glAccountId: newAcct.glAccountId, bankName: newAcct.name.trim() }),
        });
        bankAccountId = created.id;
        setAccountId(created.id);
      }
      return apiFetch<Result>(`/organizations/${orgId}/bank-transactions/import`, {
        method: 'POST',
        body: JSON.stringify({ bankAccountId, source: fileName || undefined, rows: parsed.rows }),
      });
    },
    onSuccess: (r) => {
      setResult(r);
      qc.invalidateQueries({ queryKey: ['bank-accounts', orgId] });
      qc.invalidateQueries({ queryKey: ['bank-transactions'] });
      qc.invalidateQueries({ queryKey: ['bank-transactions', orgId] });
    },
  });

  const needsNew = chosen === NEW;
  const ready = parsed.rows.length > 0 && (!needsNew || (newAcct.name.trim() && newAcct.glAccountId));

  if (result) {
    return (
      <FormModal title="Statement imported" onClose={onClose} onSubmit={onClose} submitLabel="Done">
        <p className="text-sm">
          {result.imported} new transaction{result.imported === 1 ? '' : 's'} added to For Review.
          {result.duplicates > 0 && ` ${result.duplicates} were already in Books and were skipped.`}
          {result.skippedZero > 0 && ` ${result.skippedZero} zero-amount rows were left out.`}
        </p>
      </FormModal>
    );
  }

  return (
    <FormModal
      title="Import a bank or card statement"
      onClose={onClose}
      onSubmit={() => save.mutate()}
      submitLabel={parsed.rows.length ? `Import ${parsed.rows.length} transactions` : 'Import'}
      pending={save.isPending}
      error={save.error}
      disabled={!ready}
      wide
    >
      <div className="grid grid-cols-2 gap-3">
        <Field label="Account">
          <select className="input" value={chosen} onChange={(e) => setAccountId(e.target.value)}>
            {accounts.map((a) => (
              <option key={a.id} value={a.id}>
                {a.accountName || a.bankName}
              </option>
            ))}
            <option value={NEW}>New account…</option>
          </select>
        </Field>
        <Field label="File (CSV, OFX or QFX)">
          <input type="file" accept=".csv,.ofx,.qfx,.qbo,text/csv" className="input" onChange={(e) => onFile(e.target.files?.[0])} />
        </Field>
      </div>

      {needsNew && (
        <div className="grid grid-cols-3 gap-3 p-3 bg-gray-50 rounded-lg">
          <Field label="Account name">
            <input className="input" value={newAcct.name} placeholder="Stripe card" onChange={(e) => setNewAcct({ ...newAcct, name: e.target.value })} />
          </Field>
          <Field label="Kind">
            <select className="input" value={newAcct.accountType} onChange={(e) => setNewAcct({ ...newAcct, accountType: e.target.value, glAccountId: '' })}>
              <option value="CREDIT_CARD">Card</option>
              <option value="CHECKING">Checking</option>
              <option value="SAVINGS">Savings</option>
              <option value="LINE_OF_CREDIT">Line of credit</option>
            </select>
          </Field>
          <Field label="Ledger account">
            <select className="input" value={newAcct.glAccountId} onChange={(e) => setNewAcct({ ...newAcct, glAccountId: e.target.value })}>
              <option value="">Choose…</option>
              {glChoices.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.accountNumber} {a.name}
                </option>
              ))}
            </select>
          </Field>
        </div>
      )}

      {readError && <p className="text-sm text-red-600">{readError}</p>}

      {table && map && (
        <div className="grid grid-cols-3 gap-3">
          {FIELDS.map(([k, label]) => (
            <Field key={k} label={label}>
              <select className="input" value={map[k]} onChange={(e) => setMap({ ...map, [k]: Number(e.target.value) })}>
                <option value={-1}>Not in file</option>
                {table[0].map((h, i) => (
                  <option key={i} value={i}>
                    {h || `Column ${i + 1}`}
                  </option>
                ))}
              </select>
            </Field>
          ))}
        </div>
      )}

      {(table || ofxRows) && (
        <>
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={flip} onChange={(e) => setFlip(e.target.checked)} />
            Charges show as positive numbers in this file (common for card exports)
          </label>
          <p className="text-sm text-gray-600">
            {parsed.rows.length} transactions: {formatMoney(totalIn)} in, {formatMoney(totalOut)} out.
            {parsed.problems > 0 && <span className="text-amber-600"> {parsed.problems} rows had no readable date or amount and will be left out.</span>}
          </p>
          <table className="table">
            <thead>
              <tr>
                <th>Date</th>
                <th>Description</th>
                <th className="text-right">Amount</th>
              </tr>
            </thead>
            <tbody>
              {parsed.rows.slice(0, 8).map((r, i) => (
                <tr key={i}>
                  <td className="whitespace-nowrap">{formatDate(`${r.date}T00:00:00`)}</td>
                  <td>{r.description}</td>
                  <td className={`text-right font-mono ${r.amount < 0 ? 'text-red-600' : 'text-green-600'}`}>{formatMoney(r.amount)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {parsed.rows.length > 8 && <p className="text-xs text-gray-500">and {parsed.rows.length - 8} more</p>}
        </>
      )}
    </FormModal>
  );
}
