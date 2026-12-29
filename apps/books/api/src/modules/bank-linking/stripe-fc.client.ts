import { BadRequestException, Logger } from '@nestjs/common';

const API = 'https://api.stripe.com/v1';

type Params = Record<string, string | string[] | undefined>;

function encode(params: Params): string {
  const out = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (v == null) continue;
    if (Array.isArray(v)) v.forEach((item) => out.append(`${k}[]`, item));
    else out.append(k, v);
  }
  return out.toString();
}

export class StripeFcClient {
  private readonly logger = new Logger(StripeFcClient.name);

  constructor(
    private readonly secretKey: string,
    readonly publishableKey: string,
  ) {}

  static fromEnv(): StripeFcClient | null {
    const secret = process.env.BOOKS_STRIPE_SECRET_KEY || '';
    const publishable = process.env.BOOKS_STRIPE_PUBLISHABLE_KEY || '';
    return secret && publishable ? new StripeFcClient(secret, publishable) : null;
  }

  private async call<T = any>(method: 'GET' | 'POST', path: string, params: Params = {}): Promise<T> {
    const qs = encode(params);
    const res = await fetch(method === 'GET' && qs ? `${API}${path}?${qs}` : `${API}${path}`, {
      method,
      headers: {
        Authorization: `Bearer ${this.secretKey}`,
        'Content-Type': 'application/x-www-form-urlencoded',
        'Stripe-Version': '2024-06-20',
      },
      body: method === 'POST' ? qs : undefined,
    });
    const body: any = await res.json().catch(() => ({}));
    if (!res.ok) {
      this.logger.error(`stripe ${method} ${path} -> ${res.status} ${body?.error?.message ?? ''}`);
      throw new BadRequestException(`Bank service error (${res.status}): ${body?.error?.message ?? 'Stripe refused the request'}`);
    }
    return body as T;
  }

  async customerFor(organizationId: string, name: string, email?: string): Promise<string> {
    const found = await this.call<{ data: { id: string }[] }>('GET', '/customers/search', {
      query: `metadata['books_org']:'${organizationId}'`,
    });
    if (found.data[0]) return found.data[0].id;
    const created = await this.call<{ id: string }>('POST', '/customers', {
      name,
      email,
      'metadata[books_org]': organizationId,
      'metadata[purpose]': 'books-bank-link',
    });
    return created.id;
  }

  createSession(customerId: string) {
    return this.call<{ id: string; client_secret: string }>('POST', '/financial_connections/sessions', {
      'account_holder[type]': 'customer',
      'account_holder[customer]': customerId,
      permissions: ['balances', 'transactions'],
      prefetch: ['balances'],
    });
  }

  getSession(sessionId: string) {
    return this.call<{ accounts: { data: FcAccount[] } }>('GET', `/financial_connections/sessions/${sessionId}`);
  }

  getAccount(accountId: string) {
    return this.call<FcAccount>('GET', `/financial_connections/accounts/${accountId}`);
  }

  refresh(accountId: string, feature: 'balance' | 'transactions') {
    return this.call<FcAccount>('POST', `/financial_connections/accounts/${accountId}/refresh`, { features: [feature] });
  }

  subscribeTransactions(accountId: string) {
    return this.call<FcAccount>('POST', `/financial_connections/accounts/${accountId}/subscribe`, { features: ['transactions'] });
  }

  async transactions(accountId: string): Promise<FcTransaction[]> {
    const all: FcTransaction[] = [];
    let after: string | undefined;
    for (let page = 0; page < 50; page++) {
      const r = await this.call<{ data: FcTransaction[]; has_more: boolean }>('GET', '/financial_connections/transactions', {
        account: accountId,
        limit: '100',
        starting_after: after,
      });
      all.push(...r.data);
      if (!r.has_more || r.data.length === 0) break;
      after = r.data[r.data.length - 1].id;
    }
    return all;
  }
}

export type FcAccount = {
  id: string;
  institution_name?: string;
  last4?: string;
  category?: string;
  subcategory?: string;
  balance?: { current?: Record<string, number>; cash?: { available?: Record<string, number> } } | null;
  transaction_refresh?: { status?: string } | null;
  subscriptions?: string[];
};

export type FcTransaction = {
  id: string;
  amount: number;
  description?: string;
  status?: string;
  transacted_at?: number;
};
