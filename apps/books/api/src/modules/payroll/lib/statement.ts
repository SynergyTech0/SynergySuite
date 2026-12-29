import type { ImportedPay } from '../../efile/lib/pay-import';
import type { Line } from './calc';
import type { CheckInRun } from './types';

const of = (lines: Line[], code: string): number => lines.filter((l) => l.code === code).reduce((t, l) => t + l.amountCents, 0);

export function toStatement(check: CheckInRun): ImportedPay {
  const { result } = check;
  const medicare = of(result.employerTaxes, 'medicare');
  const kind = (k: string): number => result.deductions.filter((d) => d.kind === k).reduce((t, d) => t + d.amountCents, 0);
  return {
    id: `run-${check.number}|${check.workerKey}`,
    imported: false,
    employeeId: check.workerKey,
    employeeName: check.name,
    payDate: check.payDate,
    gross: result.grossCents,
    federalWages: result.wages.federal,
    socialSecurityWages: result.wages.socialSecurity,
    medicareWages: result.wages.medicare,
    federalTax: of(result.taxes, 'federal'),
    socialSecurityTax: of(result.taxes, 'social_security'),
    medicareTax: medicare,
    additionalMedicareTax: of(result.taxes, 'medicare') - medicare,
    state: check.profile.workState || null,
    stateWages: check.profile.workState ? result.wages.state : null,
    stateTax: of(result.taxes, 'state'),
    retirement401k: kind('pretax_retirement'),
    healthCoverageCost: null,
    futaExempt: result.grossCents - result.wages.futa,
    rothRetirement: kind('roth_retirement'),
  };
}
