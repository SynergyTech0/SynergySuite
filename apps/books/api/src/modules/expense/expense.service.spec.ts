import { ExpenseService, type ExpenseUser } from './expense.service';

const admin: ExpenseUser = { id: 'u1', email: 'boss@example.com', role: 'ADMIN' };
const staff: ExpenseUser = { id: 'u2', email: 'staff@example.com', role: 'USER' };

function setup(over: Record<string, unknown> = {}, journalOver: Record<string, unknown> = {}) {
  const { reimbursable = false, paidFromAccountId = 'cash', reimbursedAt = null, journalId = null, ...rowOver } = over;
  const detail: any = { expenseId: 'e1', merchant: 'Paper Shop', reimbursable, paidFromAccountId, reimbursedAt, journalId };
  const row: any = {
    id: 'e1',
    organizationId: 'o1',
    expenseNumber: 'EXP-2026-00001',
    expenseDate: new Date('2026-12-28T00:00:00Z'),
    description: 'Paper Shop',
    amount: 42.17,
    status: 'SUBMITTED',
    accountId: 'office',
    createdBy: 'u2',
    ...rowOver,
  };
  const prisma: any = {
    expense: {
      findFirst: jest.fn(async () => ({ ...row, detail: { ...detail } })),
      updateMany: jest.fn(async ({ where, data }: any) => {
        if (where.status !== row.status) return { count: 0 };
        Object.assign(row, data);
        return { count: 1 };
      }),
      update: jest.fn(async ({ data }: any) => Object.assign(row, data)),
    },
    expenseDetail: {
      findUnique: jest.fn(async () => ({ ...detail })),
      upsert: jest.fn(async ({ update }: any) => Object.assign(detail, update)),
    },
    bankTransaction: { count: jest.fn(async () => 0) },
    auditTrailEntry: { create: jest.fn(async () => undefined) },
    account: { findFirst: jest.fn(async () => ({ id: 'payable' })) },
  };
  const journals: any = {
    create: jest.fn(async () => ({ id: 'j1' })),
    post: jest.fn(async () => undefined),
    delete: jest.fn(async () => undefined),
    reverse: jest.fn(async () => undefined),
    ...journalOver,
  };
  prisma.$transaction = jest.fn((run: any) => run(prisma));
  return { service: new ExpenseService(prisma, journals), row, detail, prisma, journals };
}

describe('expense approval', () => {
  it('posts the expense against the account that paid', async () => {
    const { service, row, detail, journals } = setup();
    await service.approve('o1', 'e1', admin);
    expect(row).toMatchObject({ status: 'APPROVED', approvedBy: 'boss@example.com' });
    expect(detail).toMatchObject({ journalId: 'j1' });
    expect(journals.create.mock.calls[0][1].lines).toMatchObject([
      { accountId: 'office', debit: 42.17 },
      { accountId: 'cash', credit: 42.17 },
    ]);
  });

  it('owes the person when they paid', async () => {
    const { service, journals } = setup({ reimbursable: true, paidFromAccountId: null });
    await service.approve('o1', 'e1', admin);
    expect(journals.create.mock.calls[0][1].lines[1]).toMatchObject({ accountId: 'payable', credit: 42.17 });
  });

  it('goes back to waiting and leaves no draft when posting fails', async () => {
    const { service, row, detail, journals } = setup({}, {
      post: jest.fn(async () => {
        throw new Error('Cannot post to closed fiscal period');
      }),
    });
    await expect(service.approve('o1', 'e1', admin)).rejects.toThrow('closed fiscal period');
    expect(row).toMatchObject({ status: 'SUBMITTED' });
    expect(detail).toMatchObject({ journalId: null });
    expect(journals.delete).toHaveBeenCalledWith('o1', 'j1');
  });

  it('refuses people who cannot approve', async () => {
    const { service, journals } = setup();
    await expect(service.approve('o1', 'e1', staff)).rejects.toThrow('admin or accountant');
    expect(journals.create).not.toHaveBeenCalled();
  });

  it('hides other people\'s expenses', async () => {
    const { service } = setup({ createdBy: 'someone-else' });
    await expect(service.get('o1', 'e1', staff)).rejects.toThrow('not found');
  });

  it('keeps the approval when the ledger entry cannot be reversed', async () => {
    const { service, row, detail } = setup({ status: 'APPROVED', journalId: 'j1', approvedBy: 'boss@example.com' }, {
      reverse: jest.fn(async () => {
        throw new Error('no');
      }),
    });
    await expect(service.undoApproval('o1', 'e1', admin)).rejects.toThrow('no');
    expect(row).toMatchObject({ status: 'APPROVED' });
    expect(detail).toMatchObject({ journalId: 'j1' });
  });

  it('keeps the approval once the person was paid back meanwhile', async () => {
    const { service, prisma } = setup({ status: 'APPROVED', journalId: 'j1', reimbursable: true });
    prisma.expenseDetail.findUnique.mockResolvedValue({ expenseId: 'e1', reimbursedAt: new Date() });
    await expect(service.undoApproval('o1', 'e1', admin)).rejects.toThrow('already reimbursed');
    expect(prisma.expenseDetail.upsert).not.toHaveBeenCalled();
  });

  it('keeps the approval once a bank line is matched to it', async () => {
    const { service, prisma } = setup({ status: 'APPROVED', journalId: 'j1' });
    prisma.bankTransaction.count.mockResolvedValue(1);
    await expect(service.undoApproval('o1', 'e1', admin)).rejects.toThrow('bank line');
  });
});
