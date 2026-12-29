import { useState } from 'react';
import { PeopleTab } from '../components/payroll/PeopleTab';
import { RunsTab } from '../components/payroll/RunsTab';
import { SettingsTab } from '../components/payroll/SettingsTab';
import { PageHeader, TabBar } from '../components/ui';
import { useAuth } from '../stores/authStore';

const TABS = [
  { key: 'runs', label: 'Pay runs' },
  { key: 'people', label: 'People' },
  { key: 'settings', label: 'Settings' },
];

export function Payroll() {
  const role = useAuth((s) => s.user?.role);
  const [tab, setTab] = useState('runs');
  if (role !== 'ADMIN' && role !== 'ACCOUNTANT') {
    return (
      <div>
        <PageHeader title="Payroll" />
        <p className="text-sm text-gray-500">Only admins and accountants can open payroll. Your own pay stubs are in HR.</p>
      </div>
    );
  }
  return (
    <div className="max-w-5xl">
      <PageHeader title="Payroll" subtitle="Paid runs post to the ledger and fill in the W-2s, 941 and 940 under Tax filings" />
      <div className="mb-5">
        <TabBar tabs={TABS} active={tab} onChange={setTab} />
      </div>
      {tab === 'runs' && <RunsTab />}
      {tab === 'people' && <PeopleTab />}
      {tab === 'settings' && <SettingsTab />}
    </div>
  );
}
