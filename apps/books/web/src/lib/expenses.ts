import type { Expense } from '../hooks/useExpenses';

export type ExpenseState = 'waiting' | 'owed' | 'done' | 'rejected';

export function expenseState(e: Pick<Expense, 'status' | 'reimbursable' | 'reimbursedAt'>): ExpenseState {
  if (e.status === 'REJECTED') return 'rejected';
  if (e.status !== 'APPROVED') return 'waiting';
  return e.reimbursable && !e.reimbursedAt ? 'owed' : 'done';
}

const cell = (v: unknown) => {
  const s = String(v ?? '');
  return `"${(/^[=+\-@\t\r]/.test(s) ? `'${s}` : s).replace(/"/g, '""')}"`;
};

export function expensesCsv(expenses: Expense[]): string {
  const head = ['Number', 'Date', 'Merchant', 'Amount', 'Account', 'Submitted by', 'Status', 'Paid back', 'Batch', 'Notes'];
  const lines = expenses.map((e) =>
    [
      e.expenseNumber,
      e.expenseDate.slice(0, 10),
      e.merchant || e.description,
      Number(e.amount).toFixed(2),
      e.account?.name,
      e.submittedBy,
      e.status,
      e.reimbursedAt?.slice(0, 10),
      e.reimbursementBatch,
      e.notes,
    ]
      .map(cell)
      .join(','),
  );
  return [head.map(cell).join(','), ...lines].join('\n');
}
