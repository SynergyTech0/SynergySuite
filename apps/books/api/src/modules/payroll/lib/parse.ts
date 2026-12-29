export class PayrollError extends Error {
  constructor(
    message: string,
    public readonly status = 400,
  ) {
    super(message);
  }
}

export type Input = Record<string, unknown>;

export const text = (v: unknown, max = 200): string => (typeof v === 'string' || typeof v === 'number' ? String(v) : '').replace(/\u0000/g, '').trim().slice(0, max);

export function num(v: unknown, name: string, { min = 0, max = 1e12, fallback = 0 } = {}): number {
  if (v === undefined || v === null || v === '') return fallback;
  const n = typeof v === 'number' ? v : Number(String(v).replace(/[$,\s]/g, ''));
  if (!Number.isFinite(n) || n < min || n > max) throw new PayrollError(`${name} must be a number from ${min} to ${max === 1e12 ? 'any amount' : max}.`);
  return n;
}

export const cents = (v: unknown, name: string): number => Math.round(num(v, name) * 100);

export function oneOf<T extends string>(v: unknown, allowed: readonly T[], name: string): T {
  if (!allowed.includes(v as T)) throw new PayrollError(`${name} must be one of: ${allowed.join(', ')}.`);
  return v as T;
}
