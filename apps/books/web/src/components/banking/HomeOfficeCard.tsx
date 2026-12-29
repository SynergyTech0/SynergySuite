import { useState } from 'react';
import { Home, Plus, Trash2 } from 'lucide-react';
import { Card, Field, FormModal } from '../ui';
import { AccountSelect } from '../forms/AccountSelect';
import { shareText } from '../../lib/homeOffice';
import type { HomeOffice } from '../../lib/homeOffice';
import { useAccounts } from '../../hooks/useAccounts';
import { useHomeOfficeActions } from '../../hooks/useBankFeed';

function HomeOfficeForm({ office, onClose }: { office: HomeOffice | null; onClose: () => void }) {
  const { save, clear } = useHomeOfficeActions();
  const equity = (useAccounts().data ?? []).filter((a) => a.accountType === 'EQUITY' && a.isActive !== false);
  const [officeSqFt, setOfficeSqFt] = useState(String(office?.officeSqFt ?? ''));
  const [homeSqFt, setHomeSqFt] = useState(String(office?.homeSqFt ?? ''));
  const [owner, setOwner] = useState<string | null>(office?.ownerAccountId ?? null);
  const ownerAccountId = owner ?? equity.find((a) => /draw/i.test(a.name))?.id ?? '';
  const [bills, setBills] = useState<{ name: string; accountId: string }[]>(office?.bills.map(({ name, accountId }) => ({ name, accountId })) ?? []);
  const change = (i: number, patch: Partial<(typeof bills)[number]>) => setBills((all) => all.map((b, k) => (k === i ? { ...b, ...patch } : b)));
  const share = { officeSqFt: Number(officeSqFt), homeSqFt: Number(homeSqFt) };
  const ready = share.officeSqFt >= 1 && share.homeSqFt > share.officeSqFt;
  return (
    <FormModal
      title="Home office share"
      submitLabel="Save"
      onClose={onClose}
      onSubmit={() => save.mutate({ ...share, ownerAccountId, bills }, { onSuccess: onClose })}
      disabled={!ready || !ownerAccountId || bills.some((b) => !b.name.trim() || !b.accountId)}
      pending={save.isPending || clear.isPending}
      error={save.error ?? clear.error}
      wide
    >
      <p className="text-sm text-gray-600">
        The company pays its share of each home bill and the rest is yours. This changes new suggestions only, not what is already in the ledger.
      </p>
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <Field label="Office, sq ft">
          <input type="number" min="1" step="any" className="input" aria-label="Office square feet" value={officeSqFt} onChange={(e) => setOfficeSqFt(e.target.value)} />
        </Field>
        <Field label="Whole home, sq ft">
          <input type="number" min="1" step="any" className="input" aria-label="Home square feet" value={homeSqFt} onChange={(e) => setHomeSqFt(e.target.value)} />
        </Field>
        <Field label="Your part goes to">
          <AccountSelect label="Account for your part" value={ownerAccountId} onChange={setOwner} filter={(a) => a.accountType !== 'EXPENSE' && a.accountType !== 'REVENUE'} />
        </Field>
      </div>
      <p className="text-sm font-medium text-gray-900">{ready ? `The company's share is ${shareText(share)}` : 'The home has to be bigger than the office'}</p>
      <div className="space-y-2">
        <p className="label">Home bills to split</p>
        {bills.map((b, i) => (
          <div key={i} className="flex flex-wrap sm:flex-nowrap items-center gap-2">
            <input className="input basis-full sm:basis-0 sm:flex-1 min-w-0" placeholder="Company, as the bank shows it" maxLength={80} aria-label={`Home bill ${i + 1}`} value={b.name} onChange={(e) => change(i, { name: e.target.value })} />
            <AccountSelect label={`Account for home bill ${i + 1}`} value={b.accountId} onChange={(accountId) => change(i, { accountId })} filter={(a) => a.accountType === 'EXPENSE'} className="input flex-1 min-w-0" />
            <button type="button" className="p-1 text-gray-400 hover:text-red-600" aria-label={`Remove home bill ${i + 1}`} onClick={() => setBills((all) => all.filter((_, k) => k !== i))}>
              <Trash2 className="w-4 h-4" />
            </button>
          </div>
        ))}
        <button type="button" className="btn-secondary text-xs py-1.5 px-3" onClick={() => setBills((all) => [...all, { name: '', accountId: '' }])}>
          <Plus className="w-3.5 h-3.5 mr-1" />
          Add a bill
        </button>
      </div>
      {office && (
        <button type="button" className="text-sm text-red-600 hover:underline" disabled={clear.isPending} onClick={() => clear.mutate(undefined, { onSuccess: onClose })}>
          Stop splitting home bills
        </button>
      )}
    </FormModal>
  );
}

export function HomeOfficeCard({ office }: { office: HomeOffice | null }) {
  const [open, setOpen] = useState(false);
  return (
    <Card className="mb-6">
      <div className="px-4 py-3 flex items-center gap-3 flex-wrap">
        <Home className="w-4 h-4 text-primary-600" />
        <div className="flex-1 min-w-0">
          <h2 className="text-sm font-semibold text-gray-900">Home office share</h2>
          <p className="text-xs text-gray-500">
            {!office
              ? 'If you work from home, set the size of your office and Books will suggest splitting home bills.'
              : office.bills.length
                ? `${shareText(office)}. Suggested for ${office.bills.map((b) => (b.seen === 0 ? `${b.name} (no lines yet)` : b.name)).join(', ')}`
                : `${shareText(office)}. Add the bills it should be suggested for`}
          </p>
        </div>
        <button className="btn-secondary text-xs py-1.5 px-3" aria-label={office ? 'Change the home office share' : 'Set up the home office share'} onClick={() => setOpen(true)}>
          {office ? 'Change' : 'Set up'}
        </button>
      </div>
      {open && <HomeOfficeForm office={office} onClose={() => setOpen(false)} />}
    </Card>
  );
}
