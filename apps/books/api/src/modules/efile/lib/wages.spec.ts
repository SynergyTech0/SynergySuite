import { isWageAccount } from './wages';

const named = (name: string, accountNumber = '6100') => ({ accountNumber, name });

describe('which accounts hold employee pay', () => {
  it.each(['Salaries and Wages', 'Payroll \u2014 Wages', 'Salary', 'Officer Compensation', "Officers' Compensation"])('takes %s', (name) => expect(isWageAccount(named(name))).toBe(true));

  it.each(['Payroll Taxes Expense', 'Payroll \u2014 Taxes', 'Wage Taxes', 'Contractors & Payroll', 'Contract Wages', 'Professional Fees', 'Employee Benefits', 'Payroll Service Fees'])('leaves %s', (name) => expect(isWageAccount(named(name))).toBe(false));

  it('takes the account chosen in payroll settings, whatever its name', () => {
    expect(isWageAccount(named('Team costs', '6150'), '6150')).toBe(true);
    expect(isWageAccount(named('Team costs', '6150'), '6100')).toBe(false);
  });
});
