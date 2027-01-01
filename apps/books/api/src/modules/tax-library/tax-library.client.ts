import { Injectable, Logger } from '@nestjs/common';

export type TaxAuthority = { cite: string; title?: string; source_url?: string; current_as_of?: string; found?: boolean };
export type TaxRule = { key: string; label: string; treatment: string; proof: string[]; forms: string[]; authorities: TaxAuthority[] };
export type TaxRules = { written: string; rules: TaxRule[] };
export type TaxHit = {
  id: string;
  citation: string;
  title: string;
  state: string;
  source_url: string;
  current_as_of: string;
  excerpt?: string;
  text?: string;
  rate_text?: string;
  read?: string;
  starts_at?: string;
};

const HOUR = 3_600_000;
const webAddress = (url?: string) => (url && /^https:\/\//i.test(url) ? url : undefined);

@Injectable()
export class TaxLibraryClient {
  private readonly logger = new Logger(TaxLibraryClient.name);
  private cached: { at: number; value: TaxRules } | null = null;
  private failedAt = 0;

  private get base() {
    return (process.env.BOOKS_TAX_LIBRARY_URL ?? '').replace(/\/+$/, '');
  }

  get on() {
    return !!this.base && !!process.env.BOOKS_TAX_LIBRARY_KEY;
  }

  private async get<T>(path: string, params: Record<string, string> = {}, timeoutMs = 3000): Promise<T> {
    const query = new URLSearchParams(params).toString();
    const res = await fetch(`${this.base}/ai/${path}${query ? `?${query}` : ''}`, {
      headers: { Authorization: `Bearer ${process.env.BOOKS_TAX_LIBRARY_KEY}` },
      redirect: 'error',
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok) throw new Error(`tax library answered ${res.status}`);
    return (await res.json()) as T;
  }

  async rules(): Promise<{ value: TaxRules | null; stale: boolean }> {
    if (!this.on) return { value: null, stale: false };
    const now = Date.now();
    if (this.cached && now - this.cached.at < HOUR) return { value: this.cached.value, stale: false };
    if (now - this.failedAt < 60_000) return { value: this.cached?.value ?? null, stale: true };
    try {
      const got = await this.get<TaxRules>('rules');
      if (!Array.isArray(got?.rules) || got.rules.length === 0) throw new Error('tax library sent no rules');
      const value: TaxRules = {
        written: String(got.written ?? ''),
        rules: got.rules.map((r) => ({
          key: r.key,
          label: r.label,
          treatment: r.treatment,
          proof: r.proof ?? [],
          forms: r.forms ?? [],
          authorities: (r.authorities ?? [])
            .filter((a) => a.found !== false)
            .map((a) => ({ cite: a.cite, title: a.title, source_url: webAddress(a.source_url), current_as_of: a.current_as_of })),
        })),
      };
      this.cached = { at: now, value };
      this.failedAt = 0;
      return { value, stale: false };
    } catch (e) {
      this.failedAt = now;
      this.logger.warn(`Tax rules not refreshed: ${(e as Error).message}`);
      return { value: this.cached?.value ?? null, stale: true };
    }
  }

  async find(question: string, cites: string[] = []): Promise<TaxHit[]> {
    const search = await this.get<{ searched?: string[]; results: TaxHit[] }>('search', { q: question.slice(0, 400), limit: '8' }, 15_000);
    const state = (search.searched ?? []).find((s) => s !== 'US');
    const rates =
      state && /\brates?\b|how much tax|percent/i.test(question)
        ? (await this.get<{ rates: { sections: TaxHit[] }[] }>('rates', { state }, 15_000).catch(() => ({ rates: [] }))).rates.flatMap((r) => r.sections)
        : [];
    const wanted = [...new Set([...cites, ...search.results.slice(0, 6).map((r) => r.read ?? r.citation)])].slice(0, 8);
    const read = (
      await Promise.all(wanted.map((cite) =>
          this.get<TaxHit>('read', { cite }, 15_000)
            .then((h): TaxHit => ({ ...h, read: cite }))
            .catch(() => null),
        ))
    ).filter((r): r is TaxHit => !!r?.text);
    const seen = new Set<string>();
    return [...rates, ...read, ...search.results].filter((h) => {
      const name = h.starts_at ? h.citation.replace(/(\([0-9A-Za-z]{1,5}\))+$/, '') + h.starts_at : h.citation;
      if (seen.has(name) || (h.read && seen.has(h.read))) return false;
      seen.add(name);
      if (h.read) seen.add(h.read);
      h.citation = name;
      h.source_url = webAddress(h.source_url) ?? '';
      return true;
    });
  }

  async about(): Promise<{ current_as_of?: string } | null> {
    return this.on ? this.get<{ current_as_of?: string }>('about').catch(() => null) : null;
  }
}
