import { useEffect, useState } from 'react';
import { useAuth } from '../../stores/authStore';
import { useEfile, useEfileAction, type Address, type Filer } from '../../hooks/useEfile';
import { AddressFields, blankAddress, Loading, Problem, Section, Text, tidyAddress } from './parts';

export function CompanyTab() {
  const isAdmin = useAuth((s) => s.user?.role) === 'ADMIN';
  const q = useEfile<{ filer: Filer | null }>('filer');
  const save = useEfileAction();
  const [f, setF] = useState({ name: '', contactName: '', contactPhone: '', contactEmail: '', bsoUserId: '', ein: '', ncWithholdingAccount: '' });
  const [address, setAddress] = useState<Address>(blankAddress);
  const filer = q.data?.filer;
  useEffect(() => {
    if (!filer) return;
    setF({ name: filer.name, contactName: filer.contactName, contactPhone: filer.contactPhone, contactEmail: filer.contactEmail, bsoUserId: filer.bsoUserId ?? '', ein: '', ncWithholdingAccount: '' });
    setAddress({ ...blankAddress, ...filer.address });
  }, [filer]);
  if (q.isLoading) return <Loading />;
  const set = (k: keyof typeof f) => (v: string) => setF({ ...f, [k]: v });
  const submit = () => {
    const optional = Object.fromEntries((['bsoUserId', 'ein', 'ncWithholdingAccount'] as const).filter((k) => f[k].trim()).map((k) => [k, f[k].trim()]));
    save.mutate({
      path: 'filer',
      body: { name: f.name.trim(), contactName: f.contactName.trim(), contactPhone: f.contactPhone.trim(), contactEmail: f.contactEmail.trim(), address: tidyAddress(address), ...optional },
    });
  };
  return (
    <Section title="Company filing details" note="Use the name and address the IRS has. Tax numbers are encrypted, and only the last four digits show again.">
      <Problem error={q.error} />
      <fieldset disabled={!isAdmin} className="grid md:grid-cols-2 gap-6">
        <div className="space-y-3">
          <Text label="Legal name" value={f.name} onChange={set('name')} />
          <AddressFields value={address} onChange={setAddress} />
        </div>
        <div className="space-y-3">
          <Text label="EIN" value={f.ein} onChange={set('ein')} placeholder={filer?.ein ?? '9 digits'} autoComplete="off" />
          <Text label="NC withholding account" value={f.ncWithholdingAccount} onChange={set('ncWithholdingAccount')} placeholder={filer?.ncWithholdingAccount ?? '9 digits'} autoComplete="off" />
          <Text label="Social Security user ID" value={f.bsoUserId} onChange={set('bsoUserId')} placeholder="8 characters, for the W-2 file" autoComplete="off" />
          <Text label="Contact name" value={f.contactName} onChange={set('contactName')} />
          <Text label="Contact phone" value={f.contactPhone} onChange={set('contactPhone')} />
          <Text label="Contact email" type="email" value={f.contactEmail} onChange={set('contactEmail')} />
        </div>
      </fieldset>
      <Problem error={save.error} />
      {isAdmin ? (
        <button className="btn-primary mt-4" disabled={save.isPending || !f.name.trim()} onClick={submit}>
          {save.isPending ? 'Saving…' : save.isSuccess ? 'Saved' : 'Save'}
        </button>
      ) : (
        <p className="mt-4 text-sm text-gray-500">An admin can change these.</p>
      )}
    </Section>
  );
}
