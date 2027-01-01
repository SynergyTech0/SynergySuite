import { useState } from 'react';
import { CheckCircle2, CircleAlert, Scale, X } from 'lucide-react';
import { useProof, useTaxLibrary } from '../../hooks/useTaxLibrary';
import { formatDate } from '../../lib/format';

type Props = {
  accountIds?: (string | null | undefined)[];
  ruleKeys?: string[];
  subject: string;
  receipt?: boolean;
  bankLineId?: string;
  journalId?: string | null;
};

export function TaxRule({ accountIds = [], ruleKeys, subject, receipt, bankLineId, journalId }: Props) {
  const { data } = useTaxLibrary();
  const [open, setOpen] = useState(false);
  if (!data?.rules || data.status === 'off') return null;
  const known = new Set(data.rules.map((r) => r.key));
  const keys = ruleKeys ? ruleKeys.filter((k) => known.has(k)) : [...new Set(accountIds.flatMap((id) => (id && data.accounts?.[id]) || []))];
  if (keys.length === 0) return null;
  return (
    <>
      <button
        type="button"
        className="inline-flex items-center text-xs text-primary-700 hover:underline"
        aria-label={`Tax rule for ${subject}`}
        onClick={() => setOpen(true)}
      >
        <Scale className="w-3 h-3 mr-1" />
        Tax rule
      </button>
      {open && <RuleDialog keys={keys} subject={subject} receipt={receipt} bankLineId={bankLineId} journalId={journalId} onClose={() => setOpen(false)} />}
    </>
  );
}

function RuleDialog({
  keys,
  subject,
  receipt,
  bankLineId,
  journalId,
  onClose,
}: Omit<Props, 'accountIds' | 'ruleKeys'> & { keys: string[]; onClose: () => void }) {
  const { data } = useTaxLibrary();
  const ask = receipt === undefined && !!(bankLineId || journalId);
  const proof = useProof(ask);
  const has = ask
    ? proof.data && ((!!bankLineId && proof.data.lines.includes(bankLineId)) || (!!journalId && proof.data.journals.includes(journalId)))
    : receipt;
  const rules = (data?.rules ?? []).filter((r) => keys.includes(r.key)).sort((a, b) => keys.indexOf(a.key) - keys.indexOf(b.key));
  return (
    <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50" role="dialog" aria-modal="true" aria-label={`Tax rule for ${subject}`}>
      <div className="bg-white rounded-xl shadow-xl w-full max-w-xl mx-4 max-h-[90vh] flex flex-col text-left whitespace-normal">
        <div className="flex items-start justify-between p-4 border-b gap-3">
          <div>
            <h2 className="text-lg font-semibold">Tax rule</h2>
            <p className="text-sm text-gray-500">{subject}</p>
          </div>
          <button type="button" onClick={onClose} className="p-1 hover:bg-gray-100 rounded" aria-label="Close">
            <X className="w-5 h-5" />
          </button>
        </div>
        <div className="p-4 overflow-y-auto space-y-5">
          <p className="text-sm text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2">
            No accountant has reviewed these rules. Check with yours before you rely on one.
          </p>
          {data?.status === 'down' && (
            <p className="text-sm text-gray-700">The tax library can&apos;t be reached right now. The rest of Books works as usual.</p>
          )}
          {data?.status === 'old' && (
            <p className="text-sm text-gray-500">The tax library can&apos;t be reached right now, so this is the last copy Books read.</p>
          )}
          {has !== undefined && data?.status !== 'down' && (
            <p className={`text-sm inline-flex items-center ${has ? 'text-green-700' : 'text-amber-700'}`}>
              {has ? <CheckCircle2 className="w-4 h-4 mr-1.5" /> : <CircleAlert className="w-4 h-4 mr-1.5" />}
              {has ? 'Receipt attached' : 'No receipt attached yet'}
            </p>
          )}
          {rules.length > 1 && <p className="text-sm text-gray-500">This account can hold more than one kind of cost. Use the rule that fits.</p>}
          {rules.map((rule) => (
            <section key={rule.key} className="space-y-2 text-sm">
              <h3 className="font-semibold text-gray-900">{rule.label}</h3>
              <p className="text-gray-700">{rule.treatment}</p>
              <div>
                <p className="font-medium text-gray-900">Proof to keep</p>
                <ul className="list-disc pl-5 text-gray-700">
                  {rule.proof.map((p) => (
                    <li key={p}>{p}</li>
                  ))}
                </ul>
              </div>
              <div>
                <p className="font-medium text-gray-900">The law</p>
                <ul className="text-gray-700">
                  {rule.authorities.map((a) => (
                    <li key={a.cite}>
                      {a.source_url ? (
                        <a className="text-primary-700 hover:underline" href={a.source_url} target="_blank" rel="noreferrer">
                          {a.cite}
                        </a>
                      ) : (
                        a.cite
                      )}
                      {a.current_as_of && <span className="text-gray-500"> as of {formatDate(a.current_as_of)}</span>}
                    </li>
                  ))}
                </ul>
              </div>
              {rule.forms.length > 0 && <p className="text-gray-500">Forms: {rule.forms.join(', ')}</p>}
            </section>
          ))}
        </div>
      </div>
    </div>
  );
}
