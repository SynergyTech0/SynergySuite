import { useState } from 'react';
import { useEfileAction, type Address, type Worker } from '../../hooks/useEfile';
import { FormModal } from '../ui';
import { AddressFields, blankAddress, Text, tidyAddress } from './parts';

export function WorkerForm({ worker, onClose }: { worker: Worker; onClose: () => void }) {
  const save = useEfileAction();
  const [last = '', first = ''] = worker.name.includes(',') ? worker.name.split(',').map((s) => s.trim()) : [worker.name.split(' ').slice(1).join(' '), worker.name.split(' ')[0]];
  const [f, setF] = useState({ firstName: worker.details?.firstName ?? first, middleName: worker.details?.middleName ?? '', lastName: worker.details?.lastName ?? last, ssn: '' });
  const [plan, setPlan] = useState(worker.details?.retirementPlan ?? false);
  const [address, setAddress] = useState<Address>({ ...blankAddress, ...worker.details?.address });
  const set = (k: keyof typeof f) => (v: string) => setF({ ...f, [k]: v });
  return (
    <FormModal
      title={`W-2 details for ${worker.name}`}
      onClose={onClose}
      onSubmit={() =>
        save.mutate(
          {
            path: `workers/${encodeURIComponent(worker.employeeId)}`,
            body: {
              firstName: f.firstName.trim(),
              ...(f.middleName.trim() ? { middleName: f.middleName.trim() } : {}),
              lastName: f.lastName.trim(),
              address: tidyAddress(address),
              retirementPlan: plan,
              ...(f.ssn.trim() ? { ssn: f.ssn.trim() } : {}),
            },
          },
          { onSuccess: onClose },
        )
      }
      submitLabel="Save"
      pending={save.isPending}
      error={save.error}
    >
      <div className="grid grid-cols-3 gap-3">
        <Text label="First name" value={f.firstName} onChange={set('firstName')} />
        <Text label="Middle" value={f.middleName} onChange={set('middleName')} />
        <Text label="Last name" value={f.lastName} onChange={set('lastName')} />
      </div>
      <Text label="Social Security number" value={f.ssn} onChange={set('ssn')} placeholder={worker.ssn ?? '9 digits'} autoComplete="off" />
      <AddressFields value={address} onChange={setAddress} />
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" checked={plan} onChange={(e) => setPlan(e.target.checked)} />
        Covered by a retirement plan at work
      </label>
    </FormModal>
  );
}
