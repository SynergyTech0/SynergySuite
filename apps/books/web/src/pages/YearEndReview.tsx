import { useState } from 'react';
import { Check, Loader2, Play } from 'lucide-react';
import { Loading, Problem } from '../components/filings/parts';
import { ReturnCard } from '../components/review/ReturnCard';
import { ReviewRow } from '../components/review/ReviewRow';
import { PageHeader, StatCard, StatGrid, TabBar } from '../components/ui';
import { useYearEnd, useYearEndActions, type Accepted, type ReviewSection } from '../hooks/useYearEnd';
import { formatMoney } from '../lib/format';
import { useAuth } from '../stores/authStore';

const YEAR = 2026;
const SHOWN = 8;
const when = (at: string) => new Date(at).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
const many = (n: number, one: string, more = `${one}s`) => `${n.toLocaleString('en-US')} ${n === 1 ? one : more}`;

function SectionCard({ section, busy, problems, onAccept }: { section: ReviewSection; busy: boolean; problems: Record<string, string>; onAccept: (items: Accepted[]) => void }) {
  const [all, setAll] = useState(false);
  const sure = section.items.filter((i) => i.suggestion?.sure === 'high');
  const items = [...section.items].sort((a, b) => Number(!!b.suggestion) - Number(!!a.suggestion));
  return (
    <section className="bg-white border border-gray-200 rounded-xl p-5 mb-5" aria-label={section.title}>
      <div className="flex items-start justify-between gap-4 flex-wrap">
        <div>
          <h2 className="font-semibold text-gray-900">
            {section.title} <span className="text-gray-400 font-normal">{section.items.length}</span>
          </h2>
          {section.note && <p className="text-sm text-gray-500">{section.note}</p>}
        </div>
        {sure.length > 1 && (
          <button className="btn-primary text-sm" disabled={busy} onClick={() => onAccept(sure.map((i) => ({ id: i.id, seal: i.seal })))}>
            <Check className="w-4 h-4 mr-1" />
            Accept the {sure.length} Books is sure of
          </button>
        )}
      </div>
      <ul className="mt-2">
        {(all ? items : items.slice(0, SHOWN)).map((item) => (
          <ReviewRow key={item.id} item={item} busy={busy} problem={problems[item.id]} onAccept={(a) => onAccept([a])} />
        ))}
      </ul>
      {items.length > SHOWN && (
        <button className="mt-2 text-sm text-primary-700 hover:underline" onClick={() => setAll(!all)}>
          {all ? 'Show fewer' : `Show all ${items.length}`}
        </button>
      )}
    </section>
  );
}

export function YearEndReview() {
  const role = useAuth((s) => s.user?.role);
  const allowed = role === 'ADMIN' || role === 'ACCOUNTANT';
  const { data, isLoading, error } = useYearEnd(YEAR);
  const actions = useYearEndActions(YEAR);
  const [tab, setTab] = useState('review');
  const [problems, setProblems] = useState<Record<string, string>>({});
  if (!allowed) {
    return (
      <div>
        <PageHeader title="Review and submit" />
        <p className="text-sm text-gray-500">Only admins and accountants can open this page.</p>
      </div>
    );
  }
  if (isLoading) return <Loading />;
  if (error || !data) return <Problem error={error ?? new Error('The review could not be loaded.')} />;

  const busy = actions.accept.isPending || actions.run.isPending || actions.undo.isPending;
  const waiting = data.sections.reduce((t, s) => t + s.items.length, 0);
  const ready = data.returns.filter((r) => r.state !== 'waiting' && r.state !== 'draft').length;
  const accept = (items: Accepted[]) =>
    actions.accept.mutate(items, { onSuccess: (r) => setProblems(Object.fromEntries(r.skipped.map((s) => [s.id, s.reason]))) });
  const { last, reading } = data;

  return (
    <div className="max-w-5xl">
      <PageHeader
        title="Review and submit"
        subtitle={`Books sorts ${YEAR}, reads the receipts and fills in the returns. You check what’s left, approve and submit.`}
        actions={
          <button className="btn-secondary" disabled={busy} onClick={() => actions.run.mutate()}>
            {actions.run.isPending ? <Loader2 className="w-4 h-4 mr-2 animate-spin" /> : <Play className="w-4 h-4 mr-2" />}
            {actions.run.isPending ? 'Working…' : 'Work on it now'}
          </button>
        }
      />
      <StatGrid>
        <StatCard label="Waiting for you" value={String(waiting)} />
        <StatCard label="Returns ready" value={`${ready} of ${data.returns.length}`} />
        <StatCard label="Bank lines in the books" value={`${data.done.lines.toLocaleString('en-US')} of ${data.done.of.toLocaleString('en-US')}`} />
        <StatCard label="Receipts read" value={String(reading.read)} />
      </StatGrid>

      <div className="my-5 text-sm text-gray-600 space-y-1">
        {last && (
          <p>
            Books last worked on this {when(last.at)}: {many(last.attached, 'receipt')} attached, {many(last.posted.length, 'line')} posted, {many(last.prepared.length, 'return')} prepared.
          </p>
        )}
        {reading.on && reading.waiting > 0 && <p>AI is still reading {many(reading.waiting, 'receipt')}. They show up here as it goes.</p>}
        {reading.failed > 0 && <p className="text-amber-700">{many(reading.failed, 'receipt')} couldn’t be read, so check {reading.failed === 1 ? 'it' : 'them'} on the Receipts page.</p>}
        <label className="inline-flex items-center gap-2">
          <input type="checkbox" checked={data.autoPost} disabled={role !== 'ADMIN' || actions.autoPost.isPending} onChange={(e) => actions.autoPost.mutate(e.target.checked)} />
          Let Books post the bank lines it’s sure of every night. You can take them back here.
        </label>
      </div>
      {last && last.posted.length > 0 && (
        <details className="mb-5 bg-white border border-gray-200 rounded-xl px-5 py-3 text-sm">
          <summary className="cursor-pointer text-gray-900">{many(last.posted.length, 'line')} Books posted by itself</summary>
          <ul className="mt-2">
            {last.posted.map((p) => (
              <li key={p.id} className="flex items-center justify-between gap-3 py-1.5 border-t border-gray-100">
                <span>
                  {p.label}, {formatMoney(p.cents, { cents: true })} to {p.account}
                </span>
                <button className="text-primary-700 hover:underline shrink-0" disabled={busy} onClick={() => actions.undo.mutate([p.id])}>
                  Take back
                </button>
              </li>
            ))}
          </ul>
        </details>
      )}
      <Problem error={actions.run.error || actions.accept.error || actions.autoPost.error || actions.undo.error} />
      {actions.accept.data && (
        <p role="status" className="mb-4 text-sm text-gray-700 bg-primary-50 border border-primary-100 rounded-lg px-4 py-2">
          Saved {actions.accept.data.accepted}.
          {actions.accept.data.skipped.length > 0 && ` ${many(actions.accept.data.skipped.length, 'item')} not saved. The reason is next to each one.`}
        </p>
      )}

      <div className="mb-5">
        <TabBar
          tabs={[
            { key: 'review', label: 'To review', count: waiting },
            { key: 'returns', label: 'Returns', count: data.returns.length },
          ]}
          active={tab}
          onChange={setTab}
        />
      </div>
      {tab === 'review' &&
        (data.sections.length ? (
          data.sections.map((s) => <SectionCard key={s.key} section={s} busy={busy} problems={problems} onAccept={accept} />)
        ) : (
          <p className="text-sm text-green-700 flex items-center gap-2">
            <Check className="w-4 h-4" /> Nothing is waiting for you. Look over the returns next.
          </p>
        ))}
      {tab === 'returns' && (
        <ul className="space-y-4">
          {data.returns.map((r) => (
            <ReturnCard key={`${r.form}-${r.quarter}`} row={r} year={YEAR} officialUrl={actions.officialUrl} />
          ))}
        </ul>
      )}
    </div>
  );
}
