import { useState } from 'react';
import { RefreshCw, Sparkles, Check, Ban, Link2, Loader2, Split, Undo2 } from 'lucide-react';
import { PageHeader, Card, TabBar } from '../components/ui';
import type { Tab } from '../components/ui';
import { formatMoney, formatDate } from '../lib/format';
import { useOrgList, num } from '../hooks/useOrgList';
import { AccountSelect } from '../components/forms/AccountSelect';
import { SimilarCharges } from '../components/banking/SimilarCharges';
import { HomeOfficeCard } from '../components/banking/HomeOfficeCard';
import { SplitLine, SplitSummary } from '../components/banking/SplitLine';
import { TaxRule } from '../components/tax/TaxRule';
import { shareText } from '../lib/homeOffice';
import type { SplitPart } from '../lib/homeOffice';
import { useBankGroups, useBankTxnActions, useHomeOffice, useHomeOfficeActions, useMatchSuggestions } from '../hooks/useBankFeed';
import type { BankGroup, BankSuggestion, BankTxn, LineChoice } from '../hooks/useBankFeed';
import { useBankAccounts, useUpdateBankFeed } from '../hooks/useBankAccounts';

type TabKey = 'review' | 'categorized' | 'excluded';

const WAITING: Record<string, string> = {
  person: 'Payment to or from a person',
  personal: 'Looks personal',
  transfer: 'Looks like a transfer, card or loan payment',
  payout: 'Card payout, waiting until it is settled whose money it is',
  'payout-recorded': 'Card payout. Customer payments are already recorded, so check it is not counted twice',
  returned: 'Returned payment',
  health: 'May mention health care, so it was not sent to AI',
  unclear: 'Not clear what this is',
  'left-out': 'You left this out last time',
  'home-setup': 'Home bill, but one of its accounts is closed. Check the home office share',
};
const FROM: Record<string, string> = { you: 'your last choice', vendor: 'known vendor', ai: 'AI suggestion' };

function SuggestionNote({ line, suggestion, changed }: { line: BankTxn; suggestion?: BankSuggestion; changed: boolean }) {
  if (changed) return <p className="text-xs text-gray-500 mt-1">Your pick</p>;
  if (!suggestion) return null;
  const home = line.metadata?.split?.homeOffice;
  if (home) return <p className="text-xs text-green-700 mt-1">Home bill, split by your office share: {shareText(home)}</p>;
  const payout = line.metadata?.payout;
  if (suggestion.why === 'payout' && line.categoryAccountId) {
    return (
      <p className="text-xs text-gray-500 mt-1">
        {payout
          ? `Card payout: ${formatMoney(payout.gross / 100)} in sales less ${formatMoney(payout.fees / 100)} in fees`
          : 'Card payout after fees. The fees are not known, so sales would show too low'}
      </p>
    );
  }
  if (!line.categoryAccountId) {
    return <p className="text-xs text-gray-500 mt-1">{WAITING[suggestion.why ?? ''] ?? 'Needs a category from you'}</p>;
  }
  const sure = suggestion.sure === 'high' ? 'Sure' : suggestion.sure === 'medium' ? 'Likely' : 'A guess';
  return (
    <p className={`text-xs mt-1 ${suggestion.sure === 'high' ? 'text-green-700' : 'text-amber-700'}`}>
      {sure}, {suggestion.why === 'mixed' ? 'you have used more than one category' : FROM[suggestion.by]}
    </p>
  );
}

export function BankFeedReview() {
  const [tab, setTab] = useState<TabKey>('review');
  const review = useOrgList<BankTxn>('bank-transactions', { status: 'UNMATCHED', take: 200 });
  const excluded = useOrgList<BankTxn>('bank-transactions', { status: 'EXCLUDED' });
  const all = useOrgList<BankTxn>('bank-transactions', { take: 500 }); // categorized = everything actioned into the books
  const matches = useMatchSuggestions();
  const bankAccountsQ = useBankAccounts();
  const updateFeed = useUpdateBankFeed();
  const groups = useBankGroups();
  const { categorize, confirm, exclude, match, undo, groupAfter } = useBankTxnActions();

  // "Categorized" = anything that's left the review queue and isn't excluded
  // (categorize sets CLEARED, matching sets MATCHED/RECONCILED, etc.).
  const categorizedRows = (all.data?.items ?? []).filter((t) => !['UNMATCHED', 'EXCLUDED'].includes(t.status));
  const categorizedCount = (all.data?.total ?? 0) - (review.data?.total ?? 0) - (excluded.data?.total ?? 0);

  const [picks, setPicks] = useState<Record<string, string>>({});
  const [splits, setSplits] = useState<Record<string, SplitPart[] | null>>({});
  const [splitting, setSplitting] = useState<BankTxn | null>(null);
  const office = useHomeOffice().data?.office ?? null;
  const { addBill } = useHomeOfficeActions();
  const partsFor = (t: BankTxn) => (t.id in splits ? splits[t.id] : t.metadata?.split?.parts ?? null);
  const choiceFor = (t: BankTxn): LineChoice => {
    const parts = partsFor(t);
    if (parts) return { id: t.id, accountId: parts[0].accountId, parts };
    return { id: t.id, accountId: pickFor(t), ...(t.metadata?.split && { whole: true }) };
  };
  const keepSplit = (t: BankTxn, parts: SplitPart[], everyBill: boolean) => {
    const done = () => {
      setSplits((s) => ({ ...s, [t.id]: parts }));
      setSplitting(null);
    };
    if (everyBill) addBill.mutate({ lineId: t.id, accountId: parts[0].accountId }, { onSuccess: done });
    else done();
  };
  const pickFor = (t: BankTxn) => picks[t.id] ?? t.categoryAccountId ?? '';
  const accountsOf = (t: BankTxn) => partsFor(t)?.map((p) => p.accountId) ?? [pickFor(t)];
  const [added, setAdded] = useState<Record<string, boolean>>({});
  const suggestionFor = (t: BankTxn) => t.metadata?.suggestion;
  const reviewRows = review.data?.items ?? [];
  const canSelect = (t: BankTxn) => (!!partsFor(t) || !!pickFor(t)) && !matches.data?.[t.id] && !added[t.id];
  const isSure = (t: BankTxn) => canSelect(t) && !!matches.data && !picks[t.id] && !(t.id in splits) && suggestionFor(t)?.sure === 'high';
  const [ticked, setTicked] = useState<Record<string, boolean>>({});
  const sureRows = reviewRows.filter(isSure);
  const chosen = reviewRows.filter((t) => ticked[t.id] && canSelect(t));
  const [adding, setAdding] = useState<string | null>(null);
  const addTogether = (lines: LineChoice[], key: string, done?: () => void) => {
    undo.reset();
    setAdding(key);
    confirm.mutate(lines, { onSuccess: done, onSettled: () => setAdding(null) });
  };
  const confirmChosen = () =>
    addTogether(
      chosen.map(choiceFor),
      'selected',
      () => setTicked({}),
    );
  const addGroup = (group: BankGroup, ids: string[]) =>
    addTogether(
      ids.map((id) => ({ id, accountId: group.account.id })),
      group.key,
    );
  const skippedIds = new Set(confirm.data?.skipped.map((s) => s.id));
  const justAdded = (confirm.variables ?? []).map((l) => l.id).filter((id) => !skippedIds.has(id));
  const takeBack = (ids: string[]) =>
    undo.mutate(ids, {
      onSuccess: () => {
        confirm.reset();
        setAdded((a) => Object.fromEntries(Object.entries(a).filter(([id]) => !ids.includes(id))));
      },
    });
  const canUndo = (t: BankTxn) => t.status === 'CLEARED' && !!t.matchedJournalId && !t.matchMethod;
  const pendingId = categorize.isPending ? (categorize.variables as { id: string } | undefined)?.id : undefined;

  const addRow = (t: BankTxn) => {
    categorize.mutate(
      choiceFor(t),
      { onSuccess: () => setAdded((a) => ({ ...a, [t.id]: true })) },
    );
  };

  const activeLoading = tab === 'review' ? review.isLoading : tab === 'excluded' ? excluded.isLoading : all.isLoading;
  const rows = tab === 'review' ? review.data?.items ?? [] : tab === 'excluded' ? excluded.data?.items ?? [] : categorizedRows;

  const tabs: Tab[] = [
    { key: 'review', label: 'For review', count: review.data?.total },
    { key: 'categorized', label: 'Categorized', count: categorizedCount },
    { key: 'excluded', label: 'Excluded', count: excluded.data?.total },
  ];

  return (
    <div>
      <PageHeader
        title="Bank feed"
        subtitle="Review and categorize downloaded transactions"
        actions={
          <button className="btn-secondary" onClick={() => updateFeed.mutate()} disabled={updateFeed.isPending}>
            {updateFeed.isPending ? <Loader2 className="w-4 h-4 mr-2 animate-spin" /> : <RefreshCw className="w-4 h-4 mr-2" />}
            {updateFeed.isPending ? 'Updating…' : 'Update'}
          </button>
        }
      />

      {updateFeed.data && (
        <div className="mb-4 text-sm text-gray-700 bg-primary-50 border border-primary-100 rounded-lg px-4 py-2">
          Synced {updateFeed.data.linked} account{updateFeed.data.linked === 1 ? '' : 's'} · {updateFeed.data.imported} new
          transaction{updateFeed.data.imported === 1 ? '' : 's'} · {updateFeed.data.categorized + updateFeed.data.aiCategorized} got a
          suggested category{updateFeed.data.remaining > 0 && ` · ${updateFeed.data.remaining - (updateFeed.data.waitingForAi ?? 0)} need one from you`}
          {!!updateFeed.data.waitingForAi && ` · AI is looking at ${updateFeed.data.waitingForAi}`}.
        </div>
      )}
      {confirm.data && (
        <div className="mb-4 text-sm text-gray-700 bg-primary-50 border border-primary-100 rounded-lg px-4 py-2">
          Added {confirm.data.added} to the ledger.
          {confirm.data.skipped.length > 0 && ` ${confirm.data.skipped.length} left in review: ${confirm.data.skipped[0].reason}.`}
          {justAdded.length > 0 && (
            <button className="ml-3 font-medium text-primary-700 hover:underline" disabled={undo.isPending} onClick={() => takeBack(justAdded)}>
              {undo.isPending ? 'Undoing…' : 'Undo'}
            </button>
          )}
        </div>
      )}
      {undo.data && (
        <div className="mb-4 text-sm text-gray-700 bg-primary-50 border border-primary-100 rounded-lg px-4 py-2">
          Put {undo.data.undone} back in review and voided {undo.data.undone === 1 ? 'its entry' : 'their entries'}.
          {undo.data.skipped.length > 0 && ` ${undo.data.skipped.length} stayed in the ledger: ${undo.data.skipped[0].reason}.`}
        </div>
      )}
      {(categorize.isError || confirm.isError || match.isError || exclude.isError || undo.isError || groupAfter.isError) && (
        <div className="mb-4 text-sm text-red-600 bg-red-50 border border-red-100 rounded-lg px-4 py-2">
          {((categorize.error || confirm.error || match.error || exclude.error || undo.error || groupAfter.error) as Error).message}
        </div>
      )}
      {updateFeed.isError && (
        <div className="mb-4 text-sm text-red-600 bg-red-50 border border-red-100 rounded-lg px-4 py-2">
          {(updateFeed.error as Error)?.message || 'Update failed.'}
        </div>
      )}

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 mb-6">
        {(bankAccountsQ.data ?? []).filter((a) => a.plaidItemId).length === 0 ? (
          <div className="bg-white border border-dashed border-gray-300 rounded-xl p-4 sm:col-span-1">
            <p className="text-sm font-semibold text-gray-900">No linked bank</p>
            <p className="text-xs text-gray-500 mt-1">Connect an account on the Banking page to pull a live balance.</p>
          </div>
        ) : (
          (bankAccountsQ.data ?? [])
            .filter((a) => a.plaidItemId)
            .slice(0, 2)
            .map((a) => (
              <div key={a.id} className="bg-white border-2 border-primary-500 rounded-xl p-4">
                <p className="text-sm font-semibold text-gray-900 truncate">
                  {a.accountName} ••{(a.accountNumber || '').slice(-4)}
                </p>
                <p className="text-2xl font-bold tabular-nums mt-1">{formatMoney(num(a.currentBalance))}</p>
                <p className="text-xs text-gray-500 mt-1">Bank balance</p>
              </div>
            ))
        )}
        <div className="bg-white border border-gray-200 rounded-xl p-4 flex items-center gap-3">
          <div className="w-9 h-9 rounded-lg bg-accent-50 flex items-center justify-center shrink-0">
            <Sparkles className="w-5 h-5 text-accent-600" />
          </div>
          <div>
            <p className="text-sm font-semibold text-gray-900">{review.data?.total ?? 0} to review</p>
            <p className="text-xs text-gray-500">Categorize each into a chart-of-accounts account, then add it to the books.</p>
          </div>
        </div>
      </div>

      {tab === 'review' && groups.data?.groups && reviewRows.length > 0 && (
        <SimilarCharges data={groups.data} adding={adding} onAdd={addGroup} onAfter={(n) => groupAfter.mutate(n)} />
      )}

      {tab === 'review' && <HomeOfficeCard office={office} />}

      <Card>
        <div className="px-4 pt-2">
          <TabBar tabs={tabs} active={tab} onChange={(k) => setTab(k as TabKey)} />
        </div>

        {tab === 'review' && !activeLoading && reviewRows.length > 0 && (
          <div className="px-4 py-3 flex items-center gap-2 border-b border-gray-100">
            <button
              className="btn-secondary text-xs py-1.5 px-3"
              disabled={sureRows.length === 0}
              onClick={() => setTicked(Object.fromEntries(sureRows.map((t) => [t.id, true])))}
            >
              Select {sureRows.length} sure
            </button>
            <button className="btn-primary text-xs py-1.5 px-3" disabled={chosen.length === 0 || confirm.isPending} onClick={confirmChosen}>
              {confirm.isPending ? <Loader2 className="w-3.5 h-3.5 mr-1 animate-spin" /> : <Check className="w-3.5 h-3.5 mr-1" />}
              Add {chosen.length} selected
            </button>
            {(review.data?.total ?? 0) > reviewRows.length && (
              <span className="text-xs text-gray-500">Showing the newest {reviewRows.length}</span>
            )}
          </div>
        )}

        {activeLoading ? (
          <div className="px-4 py-12 text-center text-sm text-gray-400">
            <Loader2 className="w-5 h-5 animate-spin inline mr-2" />
            Loading…
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="min-w-full">
              <thead>
                <tr className="border-b border-gray-200 text-xs font-semibold uppercase tracking-wider text-gray-500 bg-gray-50">
                  {tab === 'review' && <th className="pl-4 py-2.5 w-8" />}
                  <th className="px-4 py-2.5 text-left w-28">Date</th>
                  <th className="px-4 py-2.5 text-left">Description</th>
                  {tab === 'review' && <th className="px-4 py-2.5 text-left min-w-[14rem]">Category</th>}
                  <th className="px-4 py-2.5 text-right w-32">Spent</th>
                  <th className="px-4 py-2.5 text-right w-32">Received</th>
                  {tab === 'categorized' && <th className="px-4 py-2.5 text-left">Category</th>}
                  {tab !== 'excluded' && <th className="px-4 py-2.5 text-right w-44">Action</th>}
                </tr>
              </thead>
              <tbody>
                {rows.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="px-4 py-10 text-center text-sm text-gray-400">
                      Nothing here.
                    </td>
                  </tr>
                ) : (
                  rows.map((t) => {
                    const spent = t.transactionType === 'DEBIT';
                    return (
                      <tr key={t.id} className="border-b border-gray-100 last:border-0 hover:bg-gray-50">
                        {tab === 'review' && (
                          <td className="pl-4 py-2.5">
                            <input
                              type="checkbox"
                              aria-label={`Select ${t.description || 'this line'}`}
                              checked={!!ticked[t.id] && canSelect(t)}
                              disabled={!canSelect(t)}
                              onChange={(e) => setTicked((s) => ({ ...s, [t.id]: e.target.checked }))}
                            />
                          </td>
                        )}
                        <td className="px-4 py-2.5 text-sm text-gray-500 whitespace-nowrap">{formatDate(t.transactionDate)}</td>
                        <td className="px-4 py-2.5 text-sm font-medium text-gray-900">{t.description || '—'}</td>
                        {tab === 'review' && (
                          <td className="px-4 py-2.5">
                            {partsFor(t) ? (
                              <SplitSummary parts={partsFor(t)!} />
                            ) : (
                              <AccountSelect
                                label={`Category for ${t.description || 'this line'}`}
                                value={pickFor(t)}
                                onChange={(accountId) => setPicks((p) => ({ ...p, [t.id]: accountId }))}
                                className="w-full max-w-[13rem] px-2 py-1.5 text-sm rounded-md border border-gray-300 bg-white focus:outline-none focus:ring-1 focus:ring-primary-500"
                              />
                            )}
                            <SuggestionNote line={t} suggestion={suggestionFor(t)} changed={t.id in splits || (!!picks[t.id] && picks[t.id] !== t.categoryAccountId)} />
                            {!added[t.id] && (
                              <div className="flex gap-3 mt-1 text-xs">
                                <button
                                  className="inline-flex items-center text-primary-700 hover:underline"
                                  aria-label={`${partsFor(t) ? 'Change the split of' : 'Split'} ${t.description || 'this line'}`}
                                  onClick={() => {
                                    addBill.reset();
                                    setSplitting(t);
                                  }}
                                >
                                  <Split className="w-3 h-3 mr-1" />
                                  {partsFor(t) ? 'Change split' : 'Split'}
                                </button>
                                {partsFor(t) && (
                                  <button className="text-gray-500 hover:underline" aria-label={`Use one account for ${t.description || 'this line'}`} onClick={() => setSplits((s) => ({ ...s, [t.id]: null }))}>
                                    Use one account
                                  </button>
                                )}
                                <TaxRule accountIds={accountsOf(t)} subject={t.description || 'this line'} bankLineId={t.id} />
                              </div>
                            )}
                            {matches.data?.[t.id] && (
                              <p className="text-xs text-gray-500 mt-1">
                                Looks like {matches.data[t.id].reference || matches.data[t.id].entryNumber}, already in the ledger
                              </p>
                            )}
                          </td>
                        )}
                        <td className="px-4 py-2.5 text-sm text-right tabular-nums text-gray-900">{spent ? formatMoney(num(t.amount)) : ''}</td>
                        <td className="px-4 py-2.5 text-sm text-right tabular-nums text-green-700">{!spent ? formatMoney(num(t.amount)) : ''}</td>
                        {tab === 'categorized' && (
                          <>
                            <td className="px-4 py-2.5 text-sm text-gray-700">
                              {t.metadata?.split ? <SplitSummary parts={t.metadata.split.parts} /> : t.categoryAccount ? `${t.categoryAccount.accountNumber} ${t.categoryAccount.name}` : ''}
                              <div className="mt-1">
                                <TaxRule
                                  accountIds={t.metadata?.split?.parts.map((p) => p.accountId) ?? [t.categoryAccountId]}
                                  subject={t.description || 'this line'}
                                  bankLineId={t.id}
                                  journalId={t.matchedJournalId}
                                />
                              </div>
                            </td>
                            <td className="px-4 py-2.5 text-right whitespace-nowrap">
                              {canUndo(t) && (
                                <button
                                  className="btn-secondary text-xs py-1.5 px-3"
                                  aria-label={`Undo ${t.description || 'this line'}`}
                                  disabled={undo.isPending}
                                  onClick={() => takeBack([t.id])}
                                >
                                  <Undo2 className="w-3.5 h-3.5 mr-1" />
                                  Undo
                                </button>
                              )}
                            </td>
                          </>
                        )}
                        {tab === 'review' && (
                          <td className="px-4 py-2.5 text-right whitespace-nowrap">
                            <div className="inline-flex gap-1">
                              {matches.data?.[t.id] && !added[t.id] && (
                                <button
                                  className="btn-primary text-xs py-1.5 px-3"
                                  disabled={match.isPending}
                                  title={matches.data[t.id].description ?? undefined}
                                  onClick={() => match.mutate({ id: t.id, journalId: matches.data![t.id].journalId })}
                                >
                                  <Link2 className="w-3.5 h-3.5 mr-1" />
                                  Match
                                </button>
                              )}
                              <button
                                className={
                                  added[t.id]
                                    ? 'btn-secondary text-xs py-1.5 px-3 opacity-60 cursor-default'
                                    : matches.data?.[t.id]
                                      ? 'btn-secondary text-xs py-1.5 px-3'
                                      : 'btn-primary text-xs py-1.5 px-3'
                                }
                                disabled={added[t.id] || !(partsFor(t) || pickFor(t)) || pendingId === t.id}
                                onClick={() => addRow(t)}
                              >
                                {pendingId === t.id ? (
                                  <Loader2 className="w-3.5 h-3.5 mr-1 animate-spin" />
                                ) : (
                                  <Check className="w-3.5 h-3.5 mr-1" />
                                )}
                                {added[t.id] ? 'Added' : 'Add'}
                              </button>
                              <button
                                className="p-1.5 rounded-lg text-gray-400 hover:text-gray-700 hover:bg-gray-100"
                                title="Exclude"
                                onClick={() => exclude.mutate(t.id)}
                              >
                                <Ban className="w-4 h-4" />
                              </button>
                            </div>
                          </td>
                        )}
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      <p className="text-xs text-gray-400 mt-3">
        Lines come from the linked bank or an imported statement. Add posts a line to the ledger under the account you pick. Match
        ties it to an entry that is already there, so it is not counted twice.
      </p>

      {splitting && (
        <SplitLine
          key={splitting.id}
          description={splitting.description || 'This line'}
          cents={Math.round(num(splitting.amount) * 100)}
          accountId={pickFor(splitting)}
          parts={partsFor(splitting)}
          office={office}
          isHomeBill={!!splitting.metadata?.split?.homeOffice}
          saving={addBill.isPending}
          error={addBill.error}
          onSave={(parts, everyBill) => keepSplit(splitting, parts, everyBill)}
          onClose={() => setSplitting(null)}
        />
      )}
    </div>
  );
}
