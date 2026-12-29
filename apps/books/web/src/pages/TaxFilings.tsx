import { useState } from 'react';
import { CompanyTab } from '../components/filings/CompanyTab';
import { ContractorsTab } from '../components/filings/ContractorsTab';
import { CorporateTab } from '../components/filings/CorporateTab';
import { PayrollTab } from '../components/filings/PayrollTab';
import { PageHeader, TabBar } from '../components/ui';
import { useAuth } from '../stores/authStore';

const YEAR = 2026;
const TABS = [
  { key: 'contractors', label: '1099s' },
  { key: 'payroll', label: 'Payroll forms' },
  { key: 'corporate', label: 'Corporate return' },
  { key: 'company', label: 'Company details' },
];

export function TaxFilings() {
  const role = useAuth((s) => s.user?.role);
  const [tab, setTab] = useState('contractors');
  if (role !== 'ADMIN' && role !== 'ACCOUNTANT') {
    return (
      <div>
        <PageHeader title="Tax filings" />
        <p className="text-sm text-gray-500">Only admins and accountants can open tax filings.</p>
      </div>
    );
  }
  return (
    <div className="max-w-5xl">
      <PageHeader title={`${YEAR} tax filings`} subtitle="Figures come from Books, and each one opens to show the entries behind it" />
      <div className="mb-5">
        <TabBar tabs={TABS} active={tab} onChange={setTab} />
      </div>
      {tab === 'contractors' && <ContractorsTab year={YEAR} />}
      {tab === 'payroll' && <PayrollTab year={YEAR} />}
      {tab === 'corporate' && <CorporateTab year={YEAR} />}
      {tab === 'company' && <CompanyTab year={YEAR} />}
    </div>
  );
}
