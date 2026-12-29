export type TinType = 'EIN' | 'SSN';

const BAD_EIN_PREFIXES = new Set(['00', '07', '08', '09', '17', '18', '19', '28', '29', '49', '69', '70', '78', '79', '89']);

export const digitsOf = (value: string): string => value.replace(/[\s-]/g, '');

export function checkEin(value: string): string | null {
  const d = digitsOf(value);
  if (!/^\d{9}$/.test(d)) return 'An EIN has 9 digits.';
  if (BAD_EIN_PREFIXES.has(d.slice(0, 2))) return 'No EIN starts with those two digits.';
  return null;
}

export function checkSsn(value: string): string | null {
  const d = digitsOf(value);
  if (!/^\d{9}$/.test(d)) return 'A Social Security number has 9 digits.';
  if (d.startsWith('000') || d.startsWith('666') || d.startsWith('9')) return 'No Social Security number starts with those digits.';
  if (d.slice(3, 5) === '00' || d.slice(5) === '0000') return 'That is not a valid Social Security number.';
  return null;
}

export const checkTin = (value: string, type: TinType): string | null => (type === 'EIN' ? checkEin(value) : checkSsn(value));

export const maskTin = (value: string): string => `*****${digitsOf(value).slice(-4)}`;
