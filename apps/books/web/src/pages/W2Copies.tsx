import type { ReactNode } from 'react';
import { useParams } from 'react-router-dom';
import { Loading, Problem } from '../components/filings/parts';
import { money } from '../components/payroll/fields';
import { PrintPage } from '../components/payroll/PrintPage';
import type { Address, Figure } from '../hooks/useEfile';
import { usePayroll, type W2Copy } from '../hooks/usePayroll';

const COPIES = [
  ['Copy B', 'To be filed with employee’s federal tax return'],
  ['Copy C', 'For employee’s records'],
  ['Copy 2', 'To be filed with employee’s state, city or local income tax return'],
];

const amount = (f?: Figure): string => money(f?.cents ?? 0).replace('$', '');

function Box({ n, label, wide, children }: { n: string; label: string; wide?: boolean; children?: ReactNode }) {
  return (
    <div className={`border border-gray-400 p-1.5 min-h-[3rem] ${wide ? 'col-span-2' : ''}`}>
      <div className="text-[10px] text-gray-600">
        <b>{n}</b> {label}
      </div>
      <div className="tabular-nums">{children}</div>
    </div>
  );
}

function Party({ name, address: a }: { name: string; address: Address }) {
  return (
    <>
      {name}
      <br />
      {[a.line1, a.line2].filter(Boolean).join(', ')}
      <br />
      {a.city}, {a.state} {a.zip}
    </>
  );
}

export function W2Copies() {
  const { year, employeeId } = useParams();
  const q = usePayroll<W2Copy>(`w2/${year}/${encodeURIComponent(employeeId ?? '')}`, !!employeeId);
  if (q.isLoading) return <Loading />;
  if (!q.data) return <Problem error={q.error} />;
  const { w2, employer, employee } = q.data;
  const b = w2.boxes;
  return (
    <PrintPage>
      {COPIES.map(([copy, note]) => (
        <section key={copy} className="mb-8 break-after-page last:break-after-auto">
          <div className="flex justify-between mb-2">
            <b>Form W-2 Wage and Tax Statement {q.data.year}</b>
            <span className="text-xs">
              {copy}: {note}
            </span>
          </div>
          <div className="grid grid-cols-4">
            <Box n="a" label="Employee’s social security number" wide>
              {employee.ssn.replace(/^\*+/, 'XXX-XX-')}
            </Box>
            <Box n="1" label="Wages, tips, other compensation">{amount(b.wages)}</Box>
            <Box n="2" label="Federal income tax withheld">{amount(b.federalTax)}</Box>
            <Box n="b" label="Employer identification number (EIN)" wide>
              {employer.ein}
            </Box>
            <Box n="3" label="Social security wages">{amount(b.socialSecurityWages)}</Box>
            <Box n="4" label="Social security tax withheld">{amount(b.socialSecurityTax)}</Box>
            <Box n="c" label="Employer’s name, address and ZIP code" wide>
              <Party name={employer.name} address={employer.address} />
            </Box>
            <Box n="5" label="Medicare wages and tips">{amount(b.medicareWages)}</Box>
            <Box n="6" label="Medicare tax withheld">{amount(b.medicareTax)}</Box>
            <Box n="e/f" label="Employee’s name, address and ZIP code" wide>
              <Party name={employee.name} address={employee.address} />
            </Box>
            <Box n="12a" label="See instructions for box 12">{b.retirement401k?.cents ? `D ${amount(b.retirement401k)}` : ''}</Box>
            <Box n="13" label="Retirement plan">{employee.retirementPlan ? 'X' : ''}</Box>
            {w2.states.map((s) => (
              <div key={s.state} className="contents">
                <Box n="15" label="State and employer’s state ID number" wide>
                  {s.state} {employer.stateIds[s.state] ?? ''}
                </Box>
                <Box n="16" label="State wages">{amount(s.wages)}</Box>
                <Box n="17" label="State income tax">{amount(s.tax)}</Box>
              </div>
            ))}
          </div>
          <p className="mt-1 text-[10px] text-gray-600">Department of the Treasury, Internal Revenue Service</p>
        </section>
      ))}
    </PrintPage>
  );
}
