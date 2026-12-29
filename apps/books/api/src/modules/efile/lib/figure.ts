export interface Source {
  kind: 'journal' | 'bill-payment' | 'vendor-payment' | 'expense' | 'bank-line' | 'paycheck' | 'imported-pay' | 'deposit' | 'answer' | 'rule';
  id: string;
  cents: number;
  label?: string;
}

export interface Figure {
  cents: number | null;
  sources: Source[];
  missing: string[];
}

export function known(cents: number, sources: Source[] = []): Figure {
  if (!Number.isSafeInteger(cents)) throw new Error(`Not a whole number of cents: ${cents}`);
  return { cents, sources, missing: [] };
}

export function missing(...reasons: string[]): Figure {
  return { cents: null, sources: [], missing: reasons };
}

export function fromSources(sources: Source[]): Figure {
  return known(sources.reduce((sum, s) => sum + s.cents, 0), sources);
}

const unique = <T>(values: T[]): T[] => [...new Set(values)];

export function derive(inputs: Figure[], compute: (...cents: number[]) => number): Figure {
  const gaps = unique(inputs.flatMap((f) => f.missing));
  if (inputs.some((f) => f.cents === null)) {
    return { cents: null, sources: [], missing: gaps.length ? gaps : ['A figure this line needs is missing.'] };
  }
  return { cents: Math.round(compute(...inputs.map((f) => f.cents as number))), sources: [], missing: gaps };
}

export function sum(...inputs: Figure[]): Figure {
  const total = derive(inputs, (...c) => c.reduce((a, b) => a + b, 0));
  return { ...total, sources: total.cents === null ? [] : inputs.flatMap((f) => f.sources) };
}

export const minus = (a: Figure, b: Figure): Figure => derive([a, b], (x, y) => x - y);

export const times = (a: Figure, rate: number): Figure => derive([a], (x) => mulRate(x, rate));

export function mulRate(cents: number, rate: number): number {
  const scaled = Math.round(rate * 1e6);
  const product = BigInt(cents) * BigInt(scaled);
  const negative = product < 0n;
  const abs = negative ? -product : product;
  const rounded = (abs + 500000n) / 1000000n;
  return Number(negative ? -rounded : rounded);
}

export const wholeDollars = (cents: number): number => Math.sign(cents) * Math.round(Math.abs(cents) / 100) * 100;

export function toCents(value: string | number): number {
  const text = String(value).trim();
  const m = /^(-?)(\d+)(?:\.(\d+))?$/.exec(text);
  if (!m) throw new Error(`Not an amount: ${text}`);
  const fraction = (m[3] ?? '').padEnd(3, '0');
  const cents = Number(m[2]) * 100 + Number(fraction.slice(0, 2)) + (Number(fraction[2]) >= 5 ? 1 : 0);
  if (!Number.isSafeInteger(cents)) throw new Error(`Amount is too large: ${text}`);
  return m[1] ? 0 - cents : cents;
}

export const dollars = (cents: number): string => {
  const abs = Math.abs(cents);
  return `${cents < 0 ? '-' : ''}${Math.floor(abs / 100)}.${String(abs % 100).padStart(2, '0')}`;
};
