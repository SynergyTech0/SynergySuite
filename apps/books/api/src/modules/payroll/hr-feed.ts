import type { HrFeed, HrPerson, HrTimeOff } from './lib/types';
import { PayrollError } from './lib/parse';

export function hrFeed(env: NodeJS.ProcessEnv = process.env, send: typeof fetch = fetch): HrFeed {
  const base = (env.HR_INTERNAL_URL || (env.NODE_ENV === 'production' ? 'http://hr:3145' : 'http://localhost:3145')).replace(/\/$/, '');
  const get = async <T>(path: string): Promise<T> => {
    if (!env.BOOKS_SVC_TOKEN) throw new PayrollError('Books is not connected to HR. Set BOOKS_SVC_TOKEN on both apps, or add people here by hand.', 409);
    const res = await send(`${base}/api/svc/payroll/${path}`, { headers: { Authorization: `Bearer ${env.BOOKS_SVC_TOKEN}` }, signal: AbortSignal.timeout(15_000) }).catch(() => null);
    if (!res) throw new PayrollError('HR did not answer. Try again in a minute.', 502);
    if (!res.ok) throw new PayrollError(res.status === 401 ? 'HR refused the BOOKS_SVC_TOKEN that Books sent.' : `HR answered with an error (${res.status}).`, 502);
    return (await res.json()) as T;
  };
  return {
    people: () => get<HrPerson[]>('people'),
    timeOff: (from, to) => get<{ holidays: string[]; timeOff: HrTimeOff[] }>(`time-off?from=${from}&to=${to}`),
  };
}
