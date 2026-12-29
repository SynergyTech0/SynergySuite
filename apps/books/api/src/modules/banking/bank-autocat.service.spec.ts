import type { PrismaService } from '../../prisma/prisma.service';
import { BankAutoCategorizeService } from './bank-autocat.service';

const account = (id: string, name: string, accountType = 'EXPENSE') => ({ id, accountNumber: id, name, accountType, isActive: true, parentId: null });
const line = (id: string, description: string, transactionType: string, over: object = {}) => ({
  id,
  description,
  transactionType,
  amount: 10,
  transactionDate: new Date('2026-12-10T00:00:00Z'),
  merchantName: null,
  categoryAccountId: null,
  category: null,
  metadata: null,
  ...over,
});

function service(lines: ReturnType<typeof line>[], done: ReturnType<typeof line>[] = []) {
  const updates: { ids: string[]; accountId: string | null }[] = [];
  const sure: Record<string, string> = {};
  const prisma = {
    account: { findMany: async () => [account('6410', 'Software & Subscriptions'), account('4500', 'Other Income', 'REVENUE')] },
    organization: { findUnique: async () => ({ settings: null }) },
    customerPayment: { findMany: async () => [] },
    bankTransaction: {
      findMany: async ({ where }: { where: { status?: unknown } }) => (where.status === 'UNMATCHED' ? lines : done),
      updateMany: async ({ where, data }: { where: { id: { in: string[] } }; data: { categoryAccountId: string | null; metadata?: { suggestion?: { sure: string } } } }) => {
        for (const id of where.id.in) sure[id] = data.metadata?.suggestion?.sure ?? '';
        updates.push({ ids: where.id.in, accountId: data.categoryAccountId });
      },
    },
  };
  return { updates, sure, run: () => new BankAutoCategorizeService(prisma as unknown as PrismaService).run('org') };
}

describe('suggestions left by an older version', () => {
  it('are worked out again', async () => {
    const old = { categoryAccountId: '4500', category: 'Other Income' };
    const { updates, run } = service([line('returned', 'RETURN OF POSTED CHECK / ITEM', 'CREDIT', old), line('vendor', 'GITHUB INC', 'DEBIT', old)]);
    await run();
    expect(updates).toEqual([
      { ids: ['returned'], accountId: null },
      { ids: ['vendor'], accountId: '6410' },
    ]);
  });

  it('are left alone once they carry how sure they are', async () => {
    const current = { categoryAccountId: '6410', category: 'Software & Subscriptions', metadata: { suggestion: { by: 'ai', sure: 'medium' } } };
    const { updates, run } = service([line('vendor', 'EXAMPLE SOFTWARE', 'DEBIT', current)]);
    await run();
    expect(updates).toEqual([]);
  });
});

describe('card payouts', () => {
  const picked = (id: string) => line(id, 'Transfer STRIPE PAYMENTS COMPANY', 'CREDIT', { status: 'CLEARED', categoryAccountId: '4500' });

  it('wait until a person has given them the same account three times', async () => {
    const waiting = [line('p', 'STRIPE DES:TRANSFER ID:ST-A1B2C3D4E5', 'CREDIT')];
    const two = service(waiting, [picked('a'), picked('b')]);
    await two.run();
    expect(two.updates).toEqual([{ ids: ['p'], accountId: null }]);
    const three = service(waiting, [picked('a'), picked('b'), picked('c')]);
    await three.run();
    expect(three.updates).toEqual([{ ids: ['p'], accountId: '4500' }]);
  });
});

describe('past choices', () => {
  const picked = (id: string, description: string) => line(id, description, 'DEBIT', { status: 'CLEARED', categoryAccountId: '6410' });
  const learn = async (text: string, picks: number) => {
    const { sure, run } = service([line('x', text, 'DEBIT')], Array.from({ length: picks }, (_, i) => picked(`p${i}`, text)));
    await run();
    return sure.x;
  };

  it('are sure after three, or after one that a known vendor agrees with', async () => {
    expect(await learn('ZORBLAX WIDGETS', 2)).toBe('medium');
    expect(await learn('ZORBLAX WIDGETS', 3)).toBe('high');
    expect(await learn('GITHUB INC', 1)).toBe('high');
  });

  it('are never sure for lines that look personal', async () => {
    expect(await learn('FOOD LION LELAND NC', 5)).toBe('medium');
  });
});
