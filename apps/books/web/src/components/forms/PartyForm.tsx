import { useState } from 'react';
import { FormModal, Field } from '../ui';
import { useCreateOrgResource } from '../../hooks/useOrgList';

type Kind = 'customer' | 'vendor';

const blank = {
  name: '',
  company: '',
  email: '',
  phone: '',
  taxId: '',
  paymentTerms: '30',
  line1: '',
  city: '',
  state: '',
  postalCode: '',
  is1099: false,
  notes: '',
};

export function PartyForm({ kind, onClose }: { kind: Kind; onClose: () => void }) {
  const [f, setF] = useState(blank);
  const create = useCreateOrgResource<Record<string, unknown>>(kind === 'customer' ? 'customers' : 'vendors');
  const set = (k: keyof typeof blank) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) =>
    setF({ ...f, [k]: e.target.type === 'checkbox' ? (e.target as HTMLInputElement).checked : e.target.value });

  const submit = () => {
    const opt = (v: string) => v.trim() || undefined;
    const address =
      f.line1 || f.city || f.state || f.postalCode
        ? { line1: opt(f.line1), city: opt(f.city), state: opt(f.state), postalCode: opt(f.postalCode), country: 'US' }
        : undefined;
    const body: Record<string, unknown> = {
      name: f.name.trim(),
      company: opt(f.company),
      email: opt(f.email),
      phone: opt(f.phone),
      paymentTerms: f.paymentTerms ? Number(f.paymentTerms) : undefined,
      notes: opt(f.notes),
    };
    if (kind === 'customer') {
      body.billingAddress = address;
      body.taxId = opt(f.taxId);
    } else {
      body.address = address;
      body.is1099 = f.is1099;
    }
    create.mutate(body, { onSuccess: onClose });
  };

  const noun = kind === 'customer' ? 'customer' : 'vendor';
  return (
    <FormModal
      title={`New ${noun}`}
      onClose={onClose}
      onSubmit={submit}
      submitLabel={`Add ${noun}`}
      pending={create.isPending}
      error={create.error}
      disabled={!f.name.trim()}
    >
      <Field label="Name">
        <input className="input" value={f.name} onChange={set('name')} required autoFocus />
      </Field>
      <Field label="Company">
        <input className="input" value={f.company} onChange={set('company')} />
      </Field>
      <div className="grid grid-cols-2 gap-3">
        <Field label="Email">
          <input type="email" className="input" value={f.email} onChange={set('email')} />
        </Field>
        <Field label="Phone">
          <input className="input" value={f.phone} onChange={set('phone')} />
        </Field>
      </div>
      <Field label="Street address">
        <input className="input" value={f.line1} onChange={set('line1')} />
      </Field>
      <div className="grid grid-cols-3 gap-3">
        <Field label="City">
          <input className="input" value={f.city} onChange={set('city')} />
        </Field>
        <Field label="State">
          <input className="input" value={f.state} onChange={set('state')} maxLength={2} />
        </Field>
        <Field label="ZIP">
          <input className="input" value={f.postalCode} onChange={set('postalCode')} />
        </Field>
      </div>
      <div className="grid grid-cols-2 gap-3">
        <Field label="Payment terms (days)">
          <input type="number" min="0" className="input" value={f.paymentTerms} onChange={set('paymentTerms')} />
        </Field>
        {kind === 'customer' && (
          <Field label="Tax ID">
            <input className="input" value={f.taxId} onChange={set('taxId')} />
          </Field>
        )}
      </div>
      {kind === 'vendor' && (
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={f.is1099} onChange={set('is1099')} />
          Gets a 1099
        </label>
      )}
      <Field label="Notes">
        <textarea className="input" rows={2} value={f.notes} onChange={set('notes')} />
      </Field>
    </FormModal>
  );
}
