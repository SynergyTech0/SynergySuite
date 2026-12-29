export const BOXES: Record<string, string> = {
  'NEC-1a': 'Box 1a, pay for services',
  'NEC-4': 'Box 4, federal tax withheld',
  'MISC-1': 'Box 1, rent',
  'MISC-2': 'Box 2, royalties',
  'MISC-3': 'Box 3, other income',
  'MISC-4': 'Box 4, federal tax withheld',
  'MISC-6': 'Box 6, medical payments',
  'MISC-10': 'Box 10, paid to a lawyer for a settlement',
};

export const W2_BOXES: Record<string, string> = {
  wages: 'Box 1, wages',
  federalTax: 'Box 2, federal income tax',
  socialSecurityWages: 'Box 3, Social Security wages',
  socialSecurityTax: 'Box 4, Social Security tax',
  medicareWages: 'Box 5, Medicare wages',
  medicareTax: 'Box 6, Medicare tax',
  retirement401k: 'Box 12 D, 401(k)',
};

export const LINES_941: [string, string][] = [
  ['1', 'Employees paid for the 12th'],
  ['2', 'Wages'],
  ['3', 'Federal income tax withheld'],
  ['5a', 'Social Security wages'],
  ['5a-tax', 'Social Security tax'],
  ['5c', 'Medicare wages'],
  ['5c-tax', 'Medicare tax'],
  ['5d', 'Wages with extra Medicare tax'],
  ['5d-tax', 'Extra Medicare tax'],
  ['7', 'Fractions of cents'],
  ['12', 'Total tax'],
  ['13', 'Deposits made'],
  ['14', 'Balance due'],
  ['15a', 'Overpaid'],
];

export const LINES_944: [string, string][] = [
  ['1', 'Wages'],
  ['2', 'Federal income tax withheld'],
  ['4a', 'Social Security wages'],
  ['4a-tax', 'Social Security tax'],
  ['4c', 'Medicare wages'],
  ['4c-tax', 'Medicare tax'],
  ['4d', 'Wages with extra Medicare tax'],
  ['4d-tax', 'Extra Medicare tax'],
  ['6', 'Fractions of cents'],
  ['9', 'Total tax'],
  ['10', 'Deposits made'],
  ['11', 'Balance due'],
  ['12a', 'Overpaid'],
];

export const LINES_940: [string, string][] = [
  ['3', 'All pay'],
  ['4', 'Exempt pay'],
  ['5', 'Pay over $7,000 per person'],
  ['7', 'Taxable pay'],
  ['8', 'Tax before adjustments'],
  ['11', 'Credit reduction'],
  ['12', 'Total tax'],
  ['13', 'Deposits made'],
  ['14', 'Balance due'],
  ['15a', 'Overpaid'],
];

export const LINES_NC3: [string, string][] = [
  ['onW2s', 'North Carolina tax on W-2s'],
  ['on1099s', 'North Carolina tax on 1099s'],
  ['withheld', 'Total withheld'],
  ['reported', 'Reported on your NC-5 returns'],
  ['difference', 'Difference'],
];

export const INCOME: [string, string][] = [
  ['1a', 'Sales'],
  ['1b', 'Returns and discounts'],
  ['2', 'Cost of goods sold'],
  ['4', 'Dividends'],
  ['5', 'Interest'],
  ['6', 'Rent received'],
  ['7', 'Royalties received'],
  ['8', 'Capital gains'],
  ['9', 'Gains from selling business property'],
  ['10', 'Other income'],
];

export const DEDUCTIONS: [string, string][] = [
  ['12', 'Officer pay'],
  ['13', 'Wages'],
  ['14', 'Repairs'],
  ['15', 'Bad debts'],
  ['16', 'Rent'],
  ['17', 'Taxes and licenses'],
  ['18', 'Interest'],
  ['19', 'Charitable gifts'],
  ['20', 'Depreciation'],
  ['21', 'Depletion'],
  ['22', 'Advertising'],
  ['23', 'Pension and profit sharing'],
  ['24', 'Employee benefits'],
  ['25', 'Energy efficient buildings'],
  ['26', 'Other deductions'],
];

export const SPECIAL: [string, string][] = [
  ['meals-50', 'Meals, half deductible'],
  ['not-deductible', 'Not deductible'],
  ['federal-income-tax', 'Federal income tax'],
  ['tax-exempt-income', 'Tax-exempt income'],
];

export const BALANCE: [string, string][] = [
  ['L1', 'Cash'],
  ['L2a', 'Accounts receivable'],
  ['L2b', 'Less bad debt allowance'],
  ['L3', 'Inventory'],
  ['L4', 'U.S. government bonds'],
  ['L5', 'Tax-exempt securities'],
  ['L6', 'Other current assets'],
  ['L7', 'Loans to shareholders'],
  ['L8', 'Mortgage loans made'],
  ['L9', 'Other investments'],
  ['L10a', 'Buildings and equipment'],
  ['L10b', 'Less depreciation'],
  ['L11', 'Depletable assets'],
  ['L12', 'Land'],
  ['L13a', 'Intangible assets'],
  ['L13b', 'Less amortization'],
  ['L14', 'Other assets'],
  ['L16', 'Accounts payable'],
  ['L17', 'Loans due within a year'],
  ['L18', 'Other current liabilities'],
  ['L19', 'Loans from shareholders'],
  ['L20', 'Loans due later'],
  ['L21', 'Other liabilities'],
  ['L22a', 'Preferred stock'],
  ['L22b', 'Common stock'],
  ['L23', 'Paid-in capital'],
  ['L24', 'Retained earnings, set aside'],
  ['L25', 'Retained earnings'],
  ['L26', 'Equity adjustments'],
  ['L27', 'Less treasury stock'],
];

export const TOTALS_1120: [string, string][] = [
  ['11', 'Total income'],
  ['27', 'Total deductions'],
  ['28', 'Taxable income before losses'],
  ['29a', 'Earlier losses used'],
  ['30', 'Taxable income'],
  ['31', 'Total tax'],
  ['33', 'Payments made'],
  ['35', 'Amount owed'],
  ['36', 'Overpaid'],
];

export const PAYEE_KINDS: [string, string][] = [
  ['unknown', 'Not sure yet'],
  ['individual', 'A person or single-owner LLC'],
  ['partnership', 'A partnership'],
  ['corporation', 'A corporation (C or S)'],
  ['tax-exempt', 'A tax-exempt organization'],
];

export const PAID_FOR: [string, string][] = [
  ['unknown', 'Not sure yet'],
  ['services', 'Services'],
  ['legal-fees', 'Legal fees'],
  ['legal-settlement', 'A legal settlement'],
  ['medical', 'Medical services'],
  ['rent', 'Rent'],
  ['royalties', 'Royalties'],
  ['other-income', 'Something else reportable'],
  ['goods', 'Goods'],
  ['reimbursement', 'Paying back an expense'],
];

export const PAID_BY: [string, string][] = [
  ['unknown', 'Not sure yet'],
  ['check', 'Check'],
  ['ach', 'Bank transfer or Zelle'],
  ['wire', 'Wire'],
  ['cash', 'Cash'],
  ['card', 'Credit or debit card'],
  ['payment-app', 'PayPal or another app, goods and services'],
  ['payment-app-personal', 'PayPal or another app, friends and family'],
];
