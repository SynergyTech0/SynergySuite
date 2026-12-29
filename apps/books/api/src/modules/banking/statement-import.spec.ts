import { BankTransactionService } from './bank-transaction.service';

function setup(existingIds: string[] = []) {
  const created: any[] = [];
  const prisma: any = {
    bankTransaction: {
      findMany: jest.fn(async ({ where }: any) =>
        where.externalId.in.filter((id: string) => existingIds.includes(id)).map((externalId: string) => ({ externalId })),
      ),
      createMany: jest.fn(async ({ data }: any) => {
        created.push(...data);
        return { count: data.length };
      }),
    },
    $transaction: (work: any) => work(prisma),
  };
  const bankAccounts: any = { findById: jest.fn(async () => ({ id: 'b1' })), applyLines: jest.fn(async () => undefined) };
  const queue: any = { add: jest.fn(async () => undefined) };
  const service = new BankTransactionService(prisma, {} as any, bankAccounts, queue);
  return { service, created, bankAccounts, queue };
}

const rows = [
  { date: '2026-12-01', amount: -42.5, description: 'AWS' },
  { date: '2026-12-01', amount: -42.5, description: 'AWS' },
  { date: '2026-12-02', amount: 1000, description: 'Customer payment', reference: 'INV-1' },
  { date: '2026-12-03', amount: 0, description: 'Card check' },
];

describe('statement import', () => {
  it('stores positive amounts with a type, keeps same-day twins, skips zero rows', async () => {
    const { service, created, bankAccounts } = setup();
    const r = await service.importStatement('org1', { bankAccountId: 'b1', rows });
    expect(r).toEqual({ imported: 3, duplicates: 0, skippedZero: 1 });
    expect(created.map((c) => [c.amount, c.transactionType])).toEqual([
      [42.5, 'DEBIT'],
      [42.5, 'DEBIT'],
      [1000, 'CREDIT'],
    ]);
    expect(new Set(created.map((c) => c.externalId)).size).toBe(3);
    expect(bankAccounts.applyLines).toHaveBeenCalledTimes(1);
  });

  it('skips rows already imported from the same file', async () => {
    const first = setup();
    await first.service.importStatement('org1', { bankAccountId: 'b1', rows });
    const ids = first.created.map((c) => c.externalId);
    const again = setup(ids);
    const r = await again.service.importStatement('org1', { bankAccountId: 'b1', rows });
    expect(r.imported).toBe(0);
    expect(r.duplicates).toBe(3);
    expect(again.bankAccounts.applyLines).not.toHaveBeenCalled();
  });

  it('uses the bank id when the file has one', async () => {
    const { service, created } = setup();
    await service.importStatement('org1', { bankAccountId: 'b1', rows: [{ date: '2026-12-05', amount: -9, description: 'Fee', externalId: 'FITID123' }] });
    expect(created[0].externalId).toBe('FITID123');
  });
});
