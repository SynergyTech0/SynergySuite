const PAY = /\b(?:salar(?:y|ies)|wages?|officers?'?s? compensation|compensation of officers)\b/i;
const NOT_PAY = /\b(?:tax(?:es)?|contract\w*|fees?)\b/i;

export function isWageAccount(account: { accountNumber: string; name: string }, payrollNumber?: string): boolean {
  return account.accountNumber === payrollNumber || (PAY.test(account.name) && !NOT_PAY.test(account.name));
}
