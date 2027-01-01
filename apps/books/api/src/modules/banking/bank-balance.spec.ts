import { Prisma } from '@prisma/client';
import { BankAccountService } from './bank-account.service';
import { BankTransactionService } from './bank-transaction.service';

function setup(account: { currentBalance: number; accountType?: string; plaidAccessToken?: string }) {
  const bank: any = {
    id: 'b1',
    accountId: 'gl-bank',
    accountType: 'CHECKING',
    plaidItemId: null,
    plaidAccessToken: null,
    ...account,
    currentBalance: new Prisma.Decimal(account.currentBalance),
  };
  const lines: any[] = [];
  const fits = (row: any, where: any) =>
    Object.entries(where).every(([key, want]: any) => (want && typeof want === 'object' && 'not' in want ? row[key] !== want.not : row[key] === want));
  const prisma: any = {
    $transaction: (work: any) => work(prisma),
    account: {
      findFirst: async () => ({ id: 'gl-bank' }),
      findMany: async () => [{ id: 'gl-office', name: 'Office', accountType: 'EXPENSE' }],
    },
    bankAccount: {
      findFirst: async () => bank,
      create: async ({ data }: any) => data,
      findMany: async () => [bank],
      updateMany: async ({ where, data }: any) => {
        if (!fits(bank, where)) return { count: 0 };
        bank.currentBalance = bank.currentBalance.plus(data.currentBalance.increment);
        return { count: 1 };
      },
    },
    bankTransaction: {
      findMany: async () => [],
      findFirst: async ({ where }: any) => {
        const line = lines.find((l) => l.id === where.id);
        return line ? { ...line, bankAccount: bank } : null;
      },
      create: async ({ data }: any) => {
        lines.push({ ...data, matchedJournalId: null, metadata: null, updatedAt: new Date(0) });
        return data;
      },
      createMany: async ({ data }: any) => {
        for (const l of data) lines.push({ ...l, matchedJournalId: null, metadata: null, updatedAt: new Date(0) });
        return { count: data.length };
      },
      update: async ({ where, data }: any) => Object.assign(lines.find((l) => l.id === where.id), data),
      updateMany: async ({ where, data }: any) => {
        const found = lines.filter((l) => fits(l, where));
        found.forEach((l) => Object.assign(l, data));
        return { count: found.length };
      },
    },
  };
  const journals: any = { create: jest.fn(async () => ({ id: 'j1' })), post: jest.fn(async () => undefined) };
  const accounts = new BankAccountService(prisma);
  const service = new BankTransactionService(prisma, journals, accounts, { add: async () => undefined } as any);
  return { service, accounts, lines, journals, balance: () => Number(bank.currentBalance) };
}

const rows = [
  { date: '2026-05-01', amount: 1000.1, description: 'Deposit' },
  { date: '2026-05-02', amount: -200.2, description: 'Staples' },
];

describe('bank balance', () => {
  it('counts lines on top of the opening balance', async () => {
    const t = setup({ currentBalance: 5000 });
    await t.service.importStatement('org1', { bankAccountId: 'b1', rows });
    expect(t.balance()).toBe(5799.9);
    await t.service.create('org1', { bankAccountId: 'b1', transactionDate: '2026-05-03', type: 'DEBIT', amount: 0.3 } as any);
    expect(t.balance()).toBe(5799.6);
  });

  it('counts every line of a long statement', async () => {
    const t = setup({ currentBalance: 100 });
    const long = Array.from({ length: 250 }, (_, i) => ({ date: '2026-07-01', amount: i % 2 ? -1.01 : 2.02, description: `Row ${i}` }));
    expect((await t.service.importStatement('org1', { bankAccountId: 'b1', rows: long })).imported).toBe(250);
    expect(t.lines).toHaveLength(250);
    expect(t.balance()).toBe(226.25);
  });

  it('keeps the balance the bank reported on a linked account', async () => {
    const t = setup({ currentBalance: 12.34, plaidAccessToken: 'fca_1' });
    await t.service.importStatement('org1', { bankAccountId: 'b1', rows });
    await t.service.exclude('org1', t.lines[0].id);
    await t.service.create('org1', { bankAccountId: 'b1', transactionDate: '2026-05-03', type: 'CREDIT', amount: 9 } as any);
    expect(t.balance()).toBe(12.34);
  });

  it('takes a line out once, and counts it again when it is added', async () => {
    const t = setup({ currentBalance: 5000 });
    await t.service.importStatement('org1', { bankAccountId: 'b1', rows });
    const id = t.lines[1].id;
    await t.service.exclude('org1', id);
    await t.service.exclude('org1', id);
    expect(t.balance()).toBe(6000.1);
    await t.service.categorize('org1', id, { accountId: 'gl-office' });
    expect(t.balance()).toBe(5799.9);
  });

  it('leaves the balance alone when the entry cannot be made', async () => {
    const t = setup({ currentBalance: 5000 });
    await t.service.importStatement('org1', { bankAccountId: 'b1', rows });
    const id = t.lines[1].id;
    await t.service.exclude('org1', id);
    t.journals.create.mockRejectedValue(new Error('closed period'));
    await expect(t.service.categorize('org1', id, { accountId: 'gl-office' })).rejects.toThrow('closed period');
    expect(t.lines[1].status).toBe('EXCLUDED');
    expect(t.balance()).toBe(6000.1);
  });

  it('stores what is owed on a card as a negative balance, and a purchase adds to it', async () => {
    const t = setup({ currentBalance: 0, accountType: 'CREDIT_CARD' });
    const card = await t.accounts.create('org1', { name: 'Card', accountType: 'CREDIT_CARD', glAccountId: 'gl-bank', openingBalance: 500 } as any);
    expect(card.currentBalance).toBe(-500);
    await t.service.importStatement('org1', { bankAccountId: 'b1', rows: [{ date: '2026-05-01', amount: -100, description: 'Fuel' }] });
    expect(t.balance()).toBe(-100);
    expect((await t.accounts.getAccountSummary('org1')).totalCreditCardDebt).toBe(100);
  });
});
