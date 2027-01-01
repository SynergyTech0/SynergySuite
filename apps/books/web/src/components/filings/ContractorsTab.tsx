import { useState } from 'react';
import { formatMoney } from '../../lib/format';
import { useEfile, useEfileAction, type Address, type Payee, type PayeeDetails, type Report1099, type Source } from '../../hooks/useEfile';
import { FormModal, StatusPill } from '../ui';
import { FilingPanel } from './FilingPanel';
import { BOXES, PAID_BY, PAID_FOR, PAYEE_KINDS } from './labels';
import { AddressFields, blankAddress, due, FigureRow, Gaps, Loading, Pick, Problem, Section, Text, tidyAddress } from './parts';

const RESULT = {
  'form-needed': { label: 'Gets a 1099', variant: 'info' },
  'needs-answer': { label: 'Needs an answer', variant: 'warning' },
  'no-form': { label: 'No 1099', variant: 'neutral' },
} as const;

function W9Form({ payee, onClose }: { payee: PayeeDetails; onClose: () => void }) {
  const save = useEfileAction();
  const [f, setF] = useState({
    kind: payee.kind,
    foreign: payee.foreign === null ? '' : payee.foreign ? 'yes' : 'no',
    workedInUs: typeof payee.workedInUs === 'boolean' ? (payee.workedInUs ? 'yes' : 'no') : '',
    w8OnFile: payee.w8OnFile ? 'yes' : 'no',
    usualFor: payee.usualFor ?? 'unknown',
    usualBy: payee.usualBy ?? 'unknown',
    tinType: payee.tinType ?? (payee.kind === 'individual' ? 'SSN' : 'EIN'),
    businessName: payee.businessName ?? '',
    firstName: payee.firstName ?? '',
    lastName: payee.lastName ?? '',
    tin: '',
  });
  const [address, setAddress] = useState<Address>({ ...blankAddress, ...payee.address });
  const set = (k: keyof typeof f) => (v: string) => setF({ ...f, [k]: v });
  const submit = () => {
    const names = f.businessName.trim() ? { businessName: f.businessName.trim() } : f.lastName.trim() ? { firstName: f.firstName.trim(), lastName: f.lastName.trim() } : {};
    save.mutate(
      {
        path: `payees/${payee.vendorId}`,
        body: {
          kind: f.kind,
          foreign: f.foreign === '' ? null : f.foreign === 'yes',
          ...(f.foreign === 'yes' ? { workedInUs: f.workedInUs === '' ? null : f.workedInUs === 'yes', w8OnFile: f.w8OnFile === 'yes' } : {}),
          usualFor: f.usualFor,
          usualBy: f.usualBy,
          tinType: f.tinType,
          ...names,
          ...(address.line1.trim() ? { address: tidyAddress(address) } : {}),
          ...(f.tin.trim() ? { tin: f.tin.trim() } : {}),
        },
      },
      { onSuccess: onClose },
    );
  };
  return (
    <FormModal title={`W-9 details for ${payee.name}`} onClose={onClose} onSubmit={submit} submitLabel="Save" pending={save.isPending} error={save.error} wide>
      <div className="grid md:grid-cols-2 gap-6">
        <div className="space-y-3">
          <Pick label="What they are" value={f.kind} options={PAYEE_KINDS} onChange={set('kind')} />
          <Pick
            label="In the U.S.?"
            value={f.foreign}
            options={[
              ['', 'Not sure yet'],
              ['no', 'Yes, a U.S. person or business'],
              ['yes', 'No, outside the U.S.'],
            ]}
            onChange={set('foreign')}
          />
          {f.foreign === 'yes' && (
            <>
              <Pick
                label="Where they did the work"
                value={f.workedInUs}
                options={[
                  ['', 'Not sure yet'],
                  ['no', 'All of it outside the U.S.'],
                  ['yes', 'Some or all of it in the U.S.'],
                ]}
                onChange={set('workedInUs')}
              />
              <Pick
                label="Signed W-8BEN"
                value={f.w8OnFile}
                options={[
                  ['no', 'Not on file'],
                  ['yes', 'On file'],
                ]}
                onChange={set('w8OnFile')}
              />
            </>
          )}
          <Pick label="Usually paid for" value={f.usualFor} options={PAID_FOR} onChange={set('usualFor')} />
          <Pick label="Usually paid by" value={f.usualBy} options={PAID_BY} onChange={set('usualBy')} />
          <Pick
            label="Tax number type"
            value={f.tinType}
            options={[
              ['EIN', 'EIN'],
              ['SSN', 'Social Security number'],
            ]}
            onChange={(v) => setF({ ...f, tinType: v as 'EIN' | 'SSN' })}
          />
          <Text label="Tax number" value={f.tin} onChange={set('tin')} placeholder={payee.tin ?? '9 digits'} autoComplete="off" />
        </div>
        <div className="space-y-3">
          <Text label="Business name" value={f.businessName} onChange={set('businessName')} />
          <div className="grid grid-cols-2 gap-3">
            <Text label="Or first name" value={f.firstName} onChange={set('firstName')} />
            <Text label="Last name" value={f.lastName} onChange={set('lastName')} />
          </div>
          <AddressFields value={address} onChange={setAddress} />
        </div>
      </div>
    </FormModal>
  );
}

function PaymentForm({ source, onClose }: { source: Source; onClose: () => void }) {
  const save = useEfileAction();
  const [paidFor, setFor] = useState('unknown');
  const [paidBy, setBy] = useState('unknown');
  return (
    <FormModal
      title="One payment"
      onClose={onClose}
      onSubmit={() =>
        save.mutate(
          { path: 'payments', body: { kind: source.kind, id: source.id, ...(paidFor !== 'unknown' ? { paidFor } : {}), ...(paidBy !== 'unknown' ? { paidBy } : {}) } },
          { onSuccess: onClose },
        )
      }
      submitLabel="Save"
      pending={save.isPending}
      error={save.error}
    >
      <p className="text-sm text-gray-600">
        {source.label}, {formatMoney(source.cents, { cents: true })}
      </p>
      <Pick label="What it was for" value={paidFor} options={PAID_FOR} onChange={setFor} />
      <Pick label="How it was paid" value={paidBy} options={PAID_BY} onChange={setBy} />
    </FormModal>
  );
}

function PayeeCard({ payee, onEdit, onPayment }: { payee: Payee; onEdit: () => void; onPayment: (s: Source) => void }) {
  return (
    <div className="border border-gray-200 rounded-lg p-4 mb-3">
      <div className="flex justify-between items-start gap-3">
        <div className="flex items-center gap-3">
          <span className="font-medium text-gray-900">{payee.name}</span>
          <StatusPill status={payee.result} {...RESULT[payee.result]} />
        </div>
        <button className="btn-secondary text-xs py-1.5 px-3" onClick={onEdit}>
          W-9 details
        </button>
      </div>
      <div className="mt-2 space-y-2">
        <Gaps gaps={[...payee.questions, ...payee.blockers]} />
        {payee.forms.flatMap((f) => Object.entries(f.boxes).map(([box, figure]) => <FigureRow key={f.form + box} label={`${f.form} ${BOXES[box] ?? box}`} figure={figure} />))}
        {payee.result === 'no-form' && <p className="text-sm text-gray-500">{payee.reasons.map((r) => r.replace(/^[A-Z]+-\w+: ([\d.]+) is under the ([\d.]+) minimum\.$/, (_m, a, b) => `${formatMoney(Number(a))} is under the ${formatMoney(Number(b))} minimum.`)).join(' ')}</p>}
        {payee.leftOut.length > 0 && (
          <details className="text-sm text-gray-500">
            <summary className="cursor-pointer">{payee.leftOut.length} left out</summary>
            <ul className="mt-1 space-y-1">
              {payee.leftOut.map(({ source, why }) => (
                <li key={source.kind + source.id} className="flex justify-between gap-3">
                  <span>
                    {source.label}, {formatMoney(source.cents, { cents: true })}. {why}
                  </span>
                  <button className="text-primary-700 hover:underline shrink-0" onClick={() => onPayment(source)}>
                    Change
                  </button>
                </li>
              ))}
            </ul>
          </details>
        )}
      </div>
    </div>
  );
}

export function ContractorsTab({ year }: { year: number }) {
  const report = useEfile<Report1099>(`${year}/1099`);
  const payees = useEfile<PayeeDetails[]>('payees');
  const save = useEfileAction();
  const [editing, setEditing] = useState<string | null>(null);
  const [payment, setPayment] = useState<Source | null>(null);
  const [form, setForm] = useState<'1099-NEC' | '1099-MISC'>('1099-NEC');
  const [showSettled, setShowSettled] = useState(false);
  if (report.isLoading || payees.isLoading) return <Loading />;
  if (report.error || payees.error) return <Problem error={report.error || payees.error} />;
  const r = report.data as Report1099;
  const order = { 'needs-answer': 0, 'form-needed': 1, 'no-form': 2 };
  const list = [...r.payees].sort((a, b) => order[a.result] - order[b.result]);
  const isOpen = (u: Report1099['untied'][number]) => !u.answer && u.notByCard >= 60_000;
  const untied = r.untied.filter((u) => showSettled || isOpen(u));
  const target = payees.data?.find((p) => p.vendorId === editing);

  const readTemplate = async (file?: File) => {
    if (file) save.mutate({ path: `${year}/templates`, body: { form, text: await file.text() } });
  };

  return (
    <>
      <Section title="Payments without a vendor" note="A contractor paid straight from the bank shows here until you pick who it was.">
        {r.bankLinesInReview > 0 && (
          <p className="text-sm text-amber-800 mb-2">
            {r.bankLinesInReview} bank payments from {year} are still waiting in bank review, so this list is not complete.
          </p>
        )}
        {untied.length === 0 && <p className="text-sm text-gray-500">Nothing over $600 is waiting for an answer.</p>}
        {untied.map((u) => (
          <div key={u.merchant} className="flex items-center justify-between gap-3 py-2 border-b border-gray-100 last:border-0 text-sm">
            <span>
              {u.merchant}, {formatMoney(u.cents, { cents: true })} in {u.payments.length} {u.payments.length === 1 ? 'payment' : 'payments'}
              {u.answer && ' (no 1099)'}
            </span>
            <select
              className="input w-56"
              aria-label={`Vendor for ${u.merchant}`}
              value=""
              onChange={(e) => save.mutate({ path: 'merchants', body: { merchant: u.merchant, vendorId: e.target.value === 'none' ? null : e.target.value } })}
            >
              <option value="">Who was this?</option>
              <option value="none">Not reportable</option>
              {payees.data?.map((p) => (
                <option key={p.vendorId} value={p.vendorId}>
                  {p.name}
                </option>
              ))}
            </select>
          </div>
        ))}
        {r.untied.length > r.untied.filter(isOpen).length && (
          <button className="mt-2 text-sm text-primary-700 hover:underline" onClick={() => setShowSettled(!showSettled)}>
            {showSettled ? 'Show only the ones waiting' : `Show all ${r.untied.length}`}
          </button>
        )}
        {r.employees.length > 0 && (
          <details className="mt-3 text-sm text-gray-600">
            <summary className="cursor-pointer">
              Left out as employee pay: {r.employees.length} {r.employees.length === 1 ? 'name' : 'names'}, {formatMoney(r.employees.reduce((sum, e) => sum + e.cents, 0), { cents: true })}
            </summary>
            <p className="mt-2 text-gray-500">These payments are booked to a wages account, and wages go on a W-2. If one was for contract work, change its account.</p>
            <ul className="mt-1">
              {r.employees.map((e) => (
                <li key={e.name} className="py-1">
                  {e.name}, {formatMoney(e.cents, { cents: true })} in {e.payments.length} {e.payments.length === 1 ? 'payment' : 'payments'}
                </li>
              ))}
            </ul>
          </details>
        )}
      </Section>

      <Section title="Who gets a 1099" note={`1099-NEC ${due(r.dueDate.nec)?.replace('Due', 'due')}. 1099-MISC ${due(r.dueDate.misc)?.replace('Due', 'due')}.`}>
        {list.length === 0 && <p className="text-sm text-gray-500">No vendor was paid in {year}.</p>}
        {list.map((p) => (
          <PayeeCard key={p.vendorId} payee={p} onEdit={() => setEditing(p.vendorId)} onPayment={setPayment} />
        ))}
      </Section>

      <Section title="IRS template" note="The IRS only takes files made from its own template. Download it from the IRIS portal, then add it here.">
        <div className="flex items-end gap-3">
          <Pick
            label="Form"
            value={form}
            options={[
              ['1099-NEC', '1099-NEC'],
              ['1099-MISC', '1099-MISC'],
            ]}
            onChange={(v) => setForm(v as typeof form)}
          />
          <input type="file" accept=".csv" aria-label="IRS template file" onChange={(e) => readTemplate(e.target.files?.[0])} />
        </div>
      </Section>
      <Problem error={save.error} />
      <FilingPanel form={form} year={year} />

      {target && <W9Form payee={target} onClose={() => setEditing(null)} />}
      {payment && <PaymentForm source={payment} onClose={() => setPayment(null)} />}
    </>
  );
}
