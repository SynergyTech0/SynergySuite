import { Injectable, BadRequestException, NotFoundException, Logger } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { v4 as uuidv4 } from 'uuid';
import { StripeFcClient, type FcAccount, type FcTransaction } from './stripe-fc.client';

const PAY_URL = process.env.PAY_SERVICE_URL || 'http://payments:9090';
const PAY_TOKEN = process.env.PAY_SERVICE_TOKEN || '';

/**
 * Real bank connection via the shared synergy-payments Stripe Financial
 * Connections service. The raw bank credentials live only in Stripe's hosted
 * modal — we only ever hold the FC account handle, balances, and transactions.
 */
@Injectable()
export class BankLinkingService {
  private readonly logger = new Logger(BankLinkingService.name);

  private readonly fc = StripeFcClient.fromEnv();

  constructor(private readonly prisma: PrismaService) {}

  private accountType(a: FcAccount): 'CHECKING' | 'SAVINGS' | 'CREDIT_CARD' | 'LINE_OF_CREDIT' {
    if (a.subcategory === 'credit_card') return 'CREDIT_CARD';
    if (a.subcategory === 'line_of_credit') return 'LINE_OF_CREDIT';
    if (a.subcategory === 'savings') return 'SAVINGS';
    return 'CHECKING';
  }

  private async saveTransactions(bankAccountId: string, txns: FcTransaction[]) {
    let imported = 0;
    for (const tx of txns) {
      const existing = await this.prisma.bankTransaction.findFirst({ where: { bankAccountId, externalId: tx.id } });
      if (existing) {
        if (existing.status === 'PENDING' && tx.status !== 'pending') {
          await this.prisma.bankTransaction.update({
            where: { id: existing.id },
            data: {
              status: tx.status === 'void' ? 'EXCLUDED' : 'UNMATCHED',
              pending: false,
              amount: Math.abs((tx.amount || 0) / 100),
            },
          });
        }
        continue;
      }
      if (tx.status === 'void') continue;
      const amount = (tx.amount || 0) / 100;
      await this.prisma.bankTransaction.create({
        data: {
          bankAccountId,
          externalId: tx.id,
          transactionDate: tx.transacted_at ? new Date(tx.transacted_at * 1000) : new Date(),
          description: tx.description || '(no description)',
          originalDescription: tx.description,
          amount: Math.abs(amount),
          transactionType: amount >= 0 ? 'CREDIT' : 'DEBIT',
          status: tx.status === 'pending' ? 'PENDING' : 'UNMATCHED',
          pending: tx.status === 'pending',
        },
      });
      imported++;
    }
    return imported;
  }

  private async pay(path: string, method = 'GET', body?: any): Promise<any> {
    const res = await fetch(`${PAY_URL}${path}`, {
      method,
      headers: { Authorization: `Bearer ${PAY_TOKEN}`, 'Content-Type': 'application/json' },
      body: body ? JSON.stringify(body) : undefined,
    });
    if (!res.ok) {
      const text = await res.text().catch(() => '');
      this.logger.error(`payments ${method} ${path} → ${res.status} ${text}`);
      throw new BadRequestException(`Bank service error (${res.status})`);
    }
    return (await res.json()) as any;
  }

  private balUsd(balance: any): number | undefined {
    // Stripe FC balance: { current: { usd: <cents> }, ... }
    const cents = balance?.current?.usd ?? balance?.cash?.available?.usd;
    return cents != null ? cents / 100 : undefined;
  }

  /** Step 1 — create the FC link session; the SPA opens Stripe's modal with these. */
  async createSession(organizationId: string, email?: string) {
    if (this.fc) {
      const org = await this.prisma.organization.findUnique({ where: { id: organizationId } });
      if (!org) throw new NotFoundException('Company not found');
      const customer = await this.fc.customerFor(organizationId, org.legalName || org.name, email);
      const session = await this.fc.createSession(customer);
      return {
        sessionId: session.id,
        clientSecret: session.client_secret,
        publishableKey: this.fc.publishableKey,
        ref: `sb_${organizationId}_${uuidv4()}`,
      };
    }
    const s = await this.pay('/fc/session', 'POST', { purpose: 'data', email });
    return {
      sessionId: s.session_id,
      clientSecret: s.client_secret,
      publishableKey: s.publishable_key,
      ref: `sb_${organizationId}_${uuidv4()}`,
    };
  }

  /** Step 2 — after the modal, persist the linked account(s) as BankAccounts. */
  async complete(organizationId: string, sessionId: string, ref: string, glAccountId: string) {
    const gl = await this.prisma.account.findFirst({ where: { id: glAccountId, organizationId } });
    if (!gl) throw new NotFoundException('GL account not found');

    if (this.fc) {
      const session = await this.fc.getSession(sessionId);
      const linked = session.accounts?.data ?? [];
      if (linked.length === 0) throw new BadRequestException('No accounts were linked');
      const created: { id: string; bankName: string; last4: string }[] = [];
      for (const a of linked) {
        const already = await this.prisma.bankAccount.findFirst({ where: { organizationId, plaidAccessToken: a.id } });
        if (already) {
          created.push({ id: already.id, bankName: already.bankName, last4: a.last4 ?? '' });
          continue;
        }
        const balance = this.balUsd(a.balance);
        const acct = await this.prisma.bankAccount.create({
          data: {
            organizationId,
            accountId: glAccountId,
            bankName: a.institution_name || 'Bank',
            accountName: `${a.institution_name || 'Bank'} ••${a.last4 || ''}`.trim(),
            accountNumber: a.last4 || '',
            accountType: this.accountType(a),
            currency: 'USD',
            currentBalance: balance ?? 0,
            availableBalance: balance ?? 0,
            isActive: true,
            isPrimary: false,
            lastSyncAt: new Date(),
            plaidItemId: ref,
            plaidAccessToken: a.id,
          },
        });
        await this.fc.subscribeTransactions(a.id).catch((e) => this.logger.warn(`subscribe ${a.id}: ${(e as Error).message}`));
        created.push({ id: acct.id, bankName: acct.bankName, last4: a.last4 ?? '' });
      }
      return { linked: created.length, accounts: created };
    }

    const r = await this.pay(`/fc/session/${sessionId}/complete?ref=${encodeURIComponent(ref)}&purpose=data`, 'POST');
    const accounts = r.accounts || [];
    if (accounts.length === 0) throw new BadRequestException('No accounts were linked');

    let balance: number | undefined;
    try {
      balance = this.balUsd((await this.pay(`/fc/balances?ref=${encodeURIComponent(ref)}`)).balance);
    } catch {
      /* balances may lag right after link */
    }

    const created: { id: string; bankName: string; last4: string }[] = [];
    for (const a of accounts) {
      const acct = await this.prisma.bankAccount.create({
        data: {
          organizationId,
          accountId: glAccountId,
          bankName: a.institution || 'Bank',
          accountName: `${a.institution || 'Bank'} ••${a.last4 || ''}`.trim(),
          accountNumber: a.last4 || '',
          accountType: 'CHECKING',
          currency: 'USD',
          currentBalance: balance ?? 0,
          availableBalance: balance ?? 0,
          isActive: true,
          isPrimary: false,
          lastSyncAt: new Date(),
          plaidItemId: ref, // FC ref handle for balance/transaction sync
          plaidAccessToken: a.id, // Stripe FC account id
        },
      });
      created.push({ id: acct.id, bankName: acct.bankName, last4: a.last4 });
    }
    return { linked: created.length, accounts: created };
  }

  /** Step 3 (repeatable) — pull the latest balance + transactions for a linked account. */
  async sync(organizationId: string, bankAccountId: string) {
    const acct = await this.prisma.bankAccount.findFirst({ where: { id: bankAccountId, organizationId } });
    if (!acct) throw new NotFoundException('Bank account not found');
    if (!acct.plaidItemId && !acct.plaidAccessToken) {
      throw new BadRequestException('This account was added manually, not via a bank connection');
    }

    if (this.fc && acct.plaidAccessToken) {
      const fcId = acct.plaidAccessToken;
      await this.fc.refresh(fcId, 'balance').catch(() => undefined);
      await this.fc.refresh(fcId, 'transactions').catch(() => undefined);
      const live = await this.fc.getAccount(fcId);
      const balance = this.balUsd(live.balance);
      await this.prisma.bankAccount.update({
        where: { id: acct.id },
        data: { ...(balance != null && { currentBalance: balance, availableBalance: balance }), lastSyncAt: new Date() },
      });
      const imported = await this.saveTransactions(acct.id, await this.fc.transactions(fcId));
      const refreshing = live.transaction_refresh?.status === 'pending';
      return { transactionsImported: imported, ...(refreshing && imported === 0 && { status: 'refreshing' }) };
    }
    // Query by the specific Stripe FC account id so multiple accounts linked in
    // one session sync independently (ref alone maps to only one of them).
    const q = acct.plaidAccessToken
      ? `account=${encodeURIComponent(acct.plaidAccessToken)}`
      : `ref=${encodeURIComponent(acct.plaidItemId!)}`;

    try {
      const balance = this.balUsd((await this.pay(`/fc/balances?${q}`)).balance);
      if (balance != null) {
        await this.prisma.bankAccount.update({
          where: { id: acct.id },
          data: { currentBalance: balance, availableBalance: balance, lastSyncAt: new Date() },
        });
      }
    } catch {
      /* non-fatal */
    }

    const t = await this.pay(`/fc/transactions?${q}`);
    if (t.status === 'refreshing') {
      return { transactionsImported: 0, status: 'refreshing' };
    }
    let imported = 0;
    for (const tx of t.transactions || []) {
      const existing = await this.prisma.bankTransaction.findFirst({ where: { bankAccountId: acct.id, externalId: tx.id } });
      if (existing) continue;
      const amount = (tx.amount || 0) / 100;
      await this.prisma.bankTransaction.create({
        data: {
          bankAccountId: acct.id,
          externalId: tx.id,
          transactionDate: tx.transacted_at ? new Date(tx.transacted_at * 1000) : new Date(),
          description: tx.description || '(no description)',
          amount: Math.abs(amount),
          transactionType: amount >= 0 ? 'CREDIT' : 'DEBIT',
          status: tx.status === 'pending' ? 'PENDING' : 'UNMATCHED',
          pending: tx.status === 'pending',
        },
      });
      imported++;
    }
    return { transactionsImported: imported };
  }
}
