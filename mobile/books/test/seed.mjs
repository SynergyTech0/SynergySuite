const base = 'http://127.0.0.1:3055/api';
const as = (email) => async (method, path, body) => {
  const res = await fetch(base + path, {
    method,
    headers: { 'content-type': 'application/json', 'x-auth-request-email': email, 'x-auth-request-user': email, 'x-proxy-auth-secret': process.env.PX },
    body: body && JSON.stringify(body),
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`${method} ${path}: ${res.status} ${text}`);
  return text ? JSON.parse(text) : null;
};
for (let i = 0; i < 60; i++) {
  try { await fetch(`${base}/health`); break; } catch { await new Promise((r) => setTimeout(r, 1000)); }
}
const owner = as('owner@example.com');
const helper = as('helper@example.com');
const { user } = await owner('GET', '/auth/me');
const org = `/organizations/${user.organizationId}`;
await helper('GET', '/auth/me');
if ((await owner('GET', `${org}/bank-accounts`)).length) {
  console.log('already seeded');
  process.exit(0);
}
const accounts = await owner('GET', `${org}/accounts`);
const id = (name) => accounts.find((a) => a.name === name).id;
const day = (n) => new Date(Date.now() - n * 864e5).toISOString().slice(0, 10);

const checking = await owner('POST', `${org}/bank-accounts`, { name: 'Test Checking', accountType: 'CHECKING', bankName: 'Test Bank', accountNumberLast4: '0001', glAccountId: id('Checking Account'), openingBalance: 5000 });
const spend = (who, merchant, amount, account, n, reimbursable, receipt) =>
  who('POST', `${org}/expenses`, { expenseDate: day(n), amount, merchant, accountId: id(account), reimbursable, ...(reimbursable ? {} : { paidFromAccountId: id('Checking Account') }), ...(receipt && { receipt }) });
const pixel = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
const lunch = await spend(owner, 'Blue Heron Grill', 64.8, 'Travel and Entertainment', 5, false);
await owner('PUT', `${org}/expenses/${lunch.id}/approve`);
await spend(helper, 'Harbor Market', 48.12, 'Office Supplies', 1, true, { fileName: 'receipt.png', mimeType: 'image/png', base64: pixel });
await spend(helper, 'Coastal Air', 312.4, 'Travel and Entertainment', 2, false);

const line = (n, amount, description, i) => ({ date: day(n), amount, description, externalId: `seed-${i}` });
await owner('POST', `${org}/bank-transactions/import`, {
  bankAccountId: checking.id,
  source: 'seed.csv',
  rows: [
    line(1, -120, 'AMAZON WEB SERVICES AWS.AMAZON.CO', 1),
    line(1, -86.35, 'STAPLES 00112233', 2),
    line(2, -15, 'MONTHLY MAINTENANCE FEE', 3),
    line(4, -64.8, 'BLUE HERON GRILL', 4),
    line(4, -150, 'ZELLE PAYMENT TO J DOE', 5),
    line(5, 2400, 'DEPOSIT ACME CORP', 6),
    line(6, -42.1, 'SHELL OIL 5551234', 7),
  ],
});
await owner('POST', `${org}/bank-transactions/auto-categorize`, { useAi: false });

const vendor = await owner('POST', `${org}/vendors`, { name: 'Tideline Accounting' });
const bill = (n, due, amount) => owner('POST', `${org}/bills`, { vendorId: vendor.id, billDate: day(n), dueDate: day(due), lines: [{ description: 'Monthly bookkeeping review', quantity: 1, unitPrice: amount, accountId: id('Professional Fees') }] });
await bill(6, -9, 850);
await owner('POST', `${org}/bills/${(await bill(40, 8, 210)).id}/approve`);

const year = new Date().getFullYear();
const budget = await owner('POST', `${org}/budgets`, {
  budgetName: 'Operating budget', fiscalYear: year, period: 'MONTHLY',
  lineItems: [{ accountId: id('Travel and Entertainment'), budgetAmount: 6000 }, { accountId: id('Office Supplies'), budgetAmount: 2400 }],
}).catch((e) => console.log(String(e)));
if (budget) console.log('budget', budget.status);
console.log('seeded', user.role);
