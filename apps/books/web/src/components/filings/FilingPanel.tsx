import { useState } from 'react';
import { formatDate } from '../../lib/format';
import { useAuth } from '../../stores/authStore';
import { useApprovedFiles, useEfile, useEfileAction, type Filing, type FilingDetail, type FormName } from '../../hooks/useEfile';
import { StatusPill } from '../ui';
import { Gaps, Problem, Section, Text } from './parts';

const STATE: Record<Filing['state'], { label: string; variant: 'success' | 'warning' | 'danger' | 'info' | 'neutral' }> = {
  draft: { label: 'Needs answers', variant: 'warning' },
  ready: { label: 'Ready to approve', variant: 'info' },
  approved: { label: 'Approved', variant: 'info' },
  sent: { label: 'Sent', variant: 'info' },
  accepted: { label: 'Accepted', variant: 'success' },
  rejected: { label: 'Rejected', variant: 'danger' },
};

const WHERE: Record<FormName, string> = {
  '1099-NEC': 'Upload the file in the IRS IRIS portal, then enter the receipt number it gives you.',
  '1099-MISC': 'Upload the file in the IRS IRIS portal, then enter the receipt number it gives you.',
  'W-2': 'Upload the file in Social Security’s Business Services Online, then enter the receipt number it gives you. North Carolina gets the file ending in NC on its eNC3 page, or this same file if there is only one.',
  '944': 'Books cannot send this form yet. File it another way with these figures, then enter the confirmation number.',
  '941': 'Books cannot send this form yet. File it another way with these figures, then enter the confirmation number.',
  '940': 'Books cannot send this form yet. File it another way with these figures, then enter the confirmation number.',
  'NC-3': 'Enter these figures on North Carolina’s eNC3 page, where the W-2 file goes too, then enter the confirmation number.',
  '1120': 'Books cannot send this return yet. File it another way with these figures, then enter the confirmation number.',
};

export function FilingPanel({ form, year, quarter = 0 }: { form: FormName; year: number; quarter?: number }) {
  const isAdmin = useAuth((s) => s.user?.role) === 'ADMIN';
  const list = useEfile<Filing[]>(`${year}/filings`);
  const latest = (list.data ?? []).find((f) => f.form === form && f.quarter === quarter);
  const prepare = useEfileAction<FilingDetail>('POST');
  const act = useEfileAction<FilingDetail>('POST');
  const files = useApprovedFiles();
  const [name, setName] = useState('');
  const [receipt, setReceipt] = useState('');
  const [note, setNote] = useState('');

  const start = (system: 'test' | 'production') => prepare.mutate({ path: `${year}/filings`, body: { form, quarter, system } });
  const sentBefore = latest && ['sent', 'accepted'].includes(latest.state);

  return (
    <Section
      title={`File the ${form}`}
      note="Books freezes the figures, and nothing leaves Books until you take the approved file."
      actions={
        latest && (
          <div className="flex items-center gap-2">
            <span className="text-xs text-gray-500">{latest.system === 'test' ? 'Practice' : 'Real filing'}</span>
            <StatusPill status={latest.state} {...STATE[latest.state]} />
          </div>
        )
      }
    >
      {latest && ['draft', 'ready'].includes(latest.state) && <Gaps gaps={latest.gaps} done="Every figure is filled in. Check them above before you approve." />}
      {latest?.approval && (
        <p className="text-sm text-gray-600">
          Approved by {latest.approval.name} on {formatDate(latest.approval.at)}.{latest.receipt && ` Receipt ${latest.receipt}.`}
        </p>
      )}
      {latest?.note && <p className="text-sm text-gray-600">{latest.note}</p>}

      {latest?.state === 'ready' && isAdmin && (
        <div className="mt-3 flex items-end gap-3 max-w-lg">
          <div className="flex-1">
            <Text label="Type your name to approve these figures" value={name} onChange={setName} />
          </div>
          <button className="btn-primary" disabled={!name.trim() || act.isPending} onClick={() => act.mutate({ path: `filings/${latest.id}/approve`, body: { contentHash: latest.contentHash, name } })}>
            Approve
          </button>
        </div>
      )}
      {latest?.state === 'ready' && !isAdmin && <p className="mt-2 text-sm text-gray-500">An admin has to approve this.</p>}

      {latest?.state === 'approved' && isAdmin && (
        <div className="mt-3 space-y-3">
          <p className="text-sm text-gray-700">{latest.system === 'test' ? 'This is a practice run. Look the file over, but do not upload it.' : WHERE[form]}</p>
          <div className="flex items-end gap-3 flex-wrap">
            {['1099-NEC', '1099-MISC', 'W-2'].includes(form) && (
              <button className="btn-secondary" disabled={files.isPending} onClick={() => files.mutate(latest.id)}>
                Get the file
              </button>
            )}
            {latest.system === 'production' && (
              <>
                <Text label="Receipt number" value={receipt} onChange={setReceipt} />
                <button className="btn-secondary" disabled={!receipt.trim() || act.isPending} onClick={() => act.mutate({ path: `filings/${latest.id}/sent`, body: { receipt } })}>
                  I sent it
                </button>
              </>
            )}
          </div>
        </div>
      )}
      {latest?.state === 'sent' && isAdmin && (
        <div className="mt-3 flex items-end gap-3 flex-wrap">
          <Text label="What the agency said" value={note} onChange={setNote} />
          <button className="btn-secondary" onClick={() => act.mutate({ path: `filings/${latest.id}/answer`, body: { accepted: true, note } })}>
            Accepted
          </button>
          <button className="btn-secondary" onClick={() => act.mutate({ path: `filings/${latest.id}/answer`, body: { accepted: false, note } })}>
            Rejected
          </button>
        </div>
      )}
      <Problem error={prepare.error || act.error || files.error} />
      {!(sentBefore && latest.system === 'production') && (
        <div className="mt-4 flex gap-2">
          <button className="btn-secondary" disabled={prepare.isPending} onClick={() => start('test')}>
            {latest ? 'Check again' : 'Check what is missing'}
          </button>
          <button className="btn-secondary" disabled={prepare.isPending} onClick={() => start('production')}>
            Prepare the real filing
          </button>
        </div>
      )}
    </Section>
  );
}
