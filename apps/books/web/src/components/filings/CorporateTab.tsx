import { useState } from 'react';
import { useEfile, useEfileAction, type AccountLine, type Return1120 } from '../../hooks/useEfile';
import { FilingPanel } from './FilingPanel';
import { BALANCE, DEDUCTIONS, INCOME, SPECIAL, TOTALS_1120 } from './labels';
import { AmountAnswer, PaymentsAnswer } from './PaymentsAnswer';
import { due, FigureRow, Gaps, Loading, Problem, Section, Text } from './parts';

function ShareAnswer({ year, value }: { year: number; value: unknown }) {
  const save = useEfileAction();
  const [text, setText] = useState<string | null>(null);
  const shown = text ?? (typeof value === 'number' ? String(Math.round(value * 1e6) / 1e4) : '');
  const share = /^\d+(\.\d+)?$/.test(shown.trim()) ? Number(shown) / 100 : null;
  return (
    <div className="py-2 flex items-end gap-3">
      <div className="flex-1">
        <Text label="Share of sales made in North Carolina, in percent" value={shown} onChange={setText} placeholder="Not answered" />
      </div>
      <button
        className="btn-secondary"
        disabled={text === null || share === null || share > 1}
        onClick={() => save.mutate({ path: `${year}/answers`, body: { form: '1120', quarter: 0, key: 'ncShare', value: share } }, { onSuccess: () => setText(null) })}
      >
        Save
      </button>
      <Problem error={save.error} />
    </div>
  );
}

export function CorporateTab({ year }: { year: number }) {
  const q = useEfile<Return1120>(`${year}/1120`);
  const accounts = useEfile<AccountLine[]>('account-lines');
  const answers = useEfile<Record<string, unknown>>(`${year}/answers?form=1120`);
  const save = useEfileAction();
  const [all, setAll] = useState(false);
  if (q.isLoading || accounts.isLoading) return <Loading />;
  if (q.error || accounts.error) return <Problem error={q.error || accounts.error} />;
  const { federal, northCarolina } = q.data as Return1120;
  const waiting = new Set(federal.unmapped.map((u) => u.accountId));
  const rows = (accounts.data ?? []).filter((a) => all || waiting.has(a.id));
  const used = (list: [string, string][]) => list.filter(([code]) => federal.lines[code]?.cents !== 0);
  const a = answers.data ?? {};
  const ask = { year, form: '1120' };
  return (
    <>
      <Section title="Where each account goes on the return" note="Pick a line once and Books uses it every year.">
        <Problem error={save.error} />
        {rows.length === 0 && <p className="text-sm text-green-700">Every account with activity has a line.</p>}
        {rows.map((acct) => (
          <div key={acct.id} className="flex items-center justify-between gap-3 py-1.5 border-b border-gray-100 last:border-0 text-sm">
            <span>
              {acct.number} {acct.name}
            </span>
            <select
              className="input w-72"
              aria-label={`Return line for ${acct.number} ${acct.name}`}
              value={acct.line ?? ''}
              onChange={(e) => save.mutate({ path: 'account-lines', body: { accountId: acct.id, line: e.target.value || null } })}
            >
              <option value="">Pick a line…</option>
              {(acct.type === 'REVENUE' || acct.type === 'EXPENSE' ? [...INCOME, ...DEDUCTIONS, ...SPECIAL] : BALANCE).map(([code, label]) => (
                <option key={code} value={code}>
                  {/^\w{1,4}$/.test(code) ? `${code.replace('L', 'L-')} ${label}` : label}
                </option>
              ))}
            </select>
          </div>
        ))}
        <button className="mt-2 text-sm text-primary-700 hover:underline" onClick={() => setAll(!all)}>
          {all ? 'Show only accounts that need a line' : 'Show every account'}
        </button>
      </Section>

      <Section title="Form 1120" note={due(federal.dueDate)}>
        {used([...INCOME, ...DEDUCTIONS]).map(([code, label]) => (
          <FigureRow key={code} code={code} label={label} figure={federal.lines[code]} />
        ))}
        <div className="mt-3 pt-3 border-t border-gray-200">
          {TOTALS_1120.map(([code, label]) => (
            <FigureRow key={code} code={code} label={label} figure={federal.lines[code]} />
          ))}
        </div>
        <div className="mt-3">
          <Gaps gaps={federal.problems} />
        </div>
        <p className="mt-3 text-sm text-gray-500">Have an accountant look over the first return before you file it.</p>
      </Section>

      <Section title="What the ledger cannot tell" note="Enter 0 where the answer is none.">
        <div className="grid md:grid-cols-2 gap-x-6">
          <AmountAnswer label="Losses carried from earlier returns" {...ask} name="lossCarryforward" value={a.lossCarryforward} />
          <AmountAnswer label="Depreciation the tax rules allow" help="From Form 4562. Needed when the books have depreciation." {...ask} name="taxDepreciation" value={a.taxDepreciation} />
          <AmountAnswer label="Other taxes less credits" help="Schedule J. Use a minus sign when credits are larger." {...ask} name="creditsAndOtherTaxes" value={a.creditsAndOtherTaxes} />
          <AmountAnswer label="NC additions less deductions" {...ask} name="ncAdjustments" value={a.ncAdjustments} />
          <AmountAnswer label="Net worth at year end" help="For the NC franchise tax." {...ask} name="ncNetWorth" value={a.ncNetWorth} />
          <ShareAnswer year={year} value={a.ncShare} />
        </div>
        <PaymentsAnswer title="Estimated tax payments made for the year" {...ask} name="payments" value={a.payments} />
      </Section>

      <Section title="North Carolina CD-405, estimate" note={due(northCarolina.dueDate)}>
        <FigureRow label="Income tax" figure={northCarolina.incomeTax} />
        <FigureRow label="Franchise tax" figure={northCarolina.franchiseTax} />
        <FigureRow label="Total" figure={northCarolina.total} />
      </Section>
      <FilingPanel form="1120" year={year} />
    </>
  );
}
