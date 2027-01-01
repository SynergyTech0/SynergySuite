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

describe('home bills', () => {
  const POWER = 'CHECKCARD  0604 SPI*LAKESIDE-ELECTRIC   XXXXX55501   NC XXXXX1234';
  const homeOffice = { officeSqFt: 350, homeSqFt: 1800, ownerAccountId: '3200', bills: [{ name: 'Lakeside Electric', accountId: '6300' }] };
  const chart = [account('6300', 'Utilities'), account('3200', "Owner's Draws", 'EQUITY')];

  type Saved = { categoryAccountId: string | null; metadata: { split?: { parts: { accountId: string; cents: number }[] }; suggestion: { why?: string } } };
  function books(lines: ReturnType<typeof line>[], settings: object | null, done: ReturnType<typeof line>[] = [], accounts = chart) {
    const saved: Record<string, Saved> = {};
    const prisma = {
      account: { findMany: async () => accounts },
      organization: { findUnique: async () => ({ settings }) },
      customerPayment: { findMany: async () => [] },
      bankTransaction: {
        findMany: async ({ where }: { where: { status?: unknown } }) => (where.status === 'UNMATCHED' ? lines : done),
        updateMany: async ({ where, data }: { where: { id: { in: string[] } }; data: Saved }) => {
          for (const id of where.id.in) saved[id] = data;
        },
      },
    };
    return { saved, service: new BankAutoCategorizeService(prisma as unknown as PrismaService) };
  }
  const paid = (id: string) => line(id, POWER, 'DEBIT', { status: 'CLEARED', categoryAccountId: '6300', matchMethod: null });

  it('get the split suggested over earlier whole picks, in a run and after a new pick', async () => {
    for (const go of ['run', 'relearn'] as const) {
      const { saved, service } = books([line('d', POWER, 'DEBIT', { amount: 210 })], { homeOffice }, [paid('1'), paid('2'), paid('3')]);
      if (go === 'run') await service.run('org');
      else await service.relearn('org', ['LAKESIDE-ELECTRIC']);
      if (go === 'run') expect(saved.d.metadata.split?.parts).toEqual([{ accountId: '6300', cents: 4083 }, { accountId: '3200', cents: 16917 }]);
      else expect(saved.d).toBeUndefined();
    }
  });

  it('stay out of the groups that add whole lines', async () => {
    const lines = [line('d', POWER, 'DEBIT', { amount: 210 })];
    const done = [paid('1'), paid('2'), paid('3')];
    expect((await books(lines, null, done).service.groups('org', new Set())).groups).toHaveLength(1);
    expect((await books(lines, { homeOffice }, done).service.groups('org', new Set())).groups).toHaveLength(0);
  });

  it('go back to a whole line when the share is taken off', async () => {
    const split = { parts: [{ cents: 4083, accountId: '6300' }, { cents: 16917, accountId: '3200' }], homeOffice: { homeSqFt: 1800, officeSqFt: 350 } };
    const before = line('d', POWER, 'DEBIT', { amount: 210, categoryAccountId: '6300', category: 'Utilities', merchantName: 'LAKESIDE-ELECTRIC', metadata: { split, suggestion: { by: 'you', sure: 'high', why: 'home-office' } } });
    const { saved, service } = books([before], null, [paid('1')]);
    await service.run('org');
    expect(saved.d.categoryAccountId).toBe('6300');
    expect(saved.d.metadata.split).toBeUndefined();
  });

  it('wait for a person when one of the accounts is closed', async () => {
    const { saved, service } = books([line('d', POWER, 'DEBIT', { amount: 210 })], { homeOffice }, [paid('1')], [chart[0]]);
    await service.run('org');
    expect(saved.d.categoryAccountId).toBeNull();
    expect(saved.d.metadata.suggestion.why).toBe('home-setup');
  });

  it('do not teach Books that a split line belongs whole to one account', async () => {
    const split = { parts: [{ accountId: '6300', cents: 500 }, { accountId: '3200', cents: 500 }] };
    const { saved, service } = books([line('x', 'SMITH HARDWARE', 'DEBIT')], null, [line('1', 'SMITH HARDWARE', 'DEBIT', { status: 'CLEARED', categoryAccountId: '6300', metadata: { split } })]);
    await service.run('org');
    expect(saved.x.categoryAccountId).toBeNull();
  });
});
