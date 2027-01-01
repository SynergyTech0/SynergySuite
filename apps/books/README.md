# Synergy Books

Double-entry accounting for small businesses: the suite's answer to QuickBooks
and Dynamics 365 Business Central. Every invoice, bill, payment and bank
transaction posts a balanced journal entry, and the reports read those entries.

## What it does

- **Ledger**: chart of accounts (a standard one is created with each company),
  journal entries with reversal, fiscal periods and close, classes and locations,
  multi-currency, budgets.
- **Sales**: customers, estimates, invoices, credit memos, recurring invoices,
  statements, a customer portal (`/api/portal/*`, signed links, no suite sign-in
  needed) and online payments through Stripe or Square.
- **Purchases**: vendors, bills, vendor credits, purchase orders with receiving,
  check printing.
- **Expenses**: anyone can submit one with a photo or PDF receipt (up to 3 MB, kept in
  the database). An admin or accountant approves it, which posts it to the ledger:
  against the account that paid, or against 2150 Employee Reimbursements Payable when a
  person paid. Paying people back is recorded in batches and posts one entry.
- **Banking**: bank accounts, statement import, reconciliation, card transactions.
  A linked account shows the balance the bank reports. An account added by hand shows its opening
  balance plus its lines, apart from the ones left out; what is owed on a card is negative.
  Lines wait in For review, where Books suggests a category or an entry already in the
  ledger; nothing posts until a person adds or matches the line.
- **Payroll**: pay runs for the people HR lists, posted to the ledger when paid. See below.
- **Time**: timesheets and EFTPS deposit files.
- **Inventory**: items, bundles, stock on hand.
- **Fixed assets**: depreciation schedules.
- **Sales tax**: rates, liabilities and filing.
- **Tax filings**: works out 1099-NEC, 1099-MISC, W-2, 941, 940 and 1120 figures for a
  calendar year from payments, imported paychecks and the ledger, with the entries behind
  each figure, on the Tax Filings page. Anything unknown is listed as missing, including bank
  payments that name no vendor. Pay that went out with no tax taken out can say what was due
  but not withheld, so the 941 counts it and the W-2 leaves it out. An admin approves the exact figures
  before Books releases the 1099 upload file (in the IRS's own template) or the W-2 file
  for Social Security. The 941, 940 and 1120 are figures only; Books does not send them.
  Tax numbers are encrypted and shown as the last four digits. Only admins and
  accountants can open any of it.
- **Reports**: profit and loss, balance sheet, trial balance, cash flow, A/R and
  A/P aging, exported as CSV or PDF.
- **Budgets and forecasts**: plans by account and month, quarter or year (typed in,
  spread from an annual amount, or started from last year's actuals plus a percent),
  optionally for one class or location; budget vs actual straight from posted
  journals with favorable and unfavorable variance; rolling forecasts that keep
  actuals for closed periods and project the rest by run rate, trend or the plan.
- **Multi-company and consolidation**: an admin can add companies, each with its own
  currency and chart of accounts, and give people access with a role per company;
  the company menu switches between them. Intercompany charges, loans and
  settlements post a journal in both companies at once (through 1450 Intercompany
  Receivable and 2450 Intercompany Payable). A consolidation group reports its
  companies in one currency, with a column per company, the eliminations and the
  group total; balance sheets translate at the closing rate, income at the period's
  average rate, and the difference shows as the currency translation adjustment.
- **AI**: categorization, tax classification and a tax advisor run on the suite's
  shared model setting (`AI_*`, or `BOOKS_AI_*` to give Books its own model), so
  any OpenAI-compatible server or Anthropic works. Without a model these features
  are off and everything else still works.

## How it fits the suite

- Sign-in is the suite's. The gateway passes the signed-in user; Books creates
  their user record on first visit. The first person in gets the company
  (named by `BOOKS_COMPANY_NAME`) as an admin; later people join it as users.
- One server: NestJS serves the API under `/api` and the built web app at the
  same origin, on the suite port for `books` (3055).
- Other suite apps reach Books over `/api/svc/*` with `Authorization: Bearer
  BOOKS_SVC_TOKEN`: the Portal add-on reads a client's invoices
  (`GET /api/svc/invoices?email=`), and Projects creates draft invoices from
  approved time and expenses (`POST /api/svc/invoices`). Drafts go to
  `BOOKS_SVC_ORG_ID`, else the oldest company, and post to the ledger when sent.
- Background jobs (invoice email, recurring invoices) use Bull, which needs Redis.
  `deploy/compose.yml` runs one.

## Run it locally

```sh
npm ci && npm run build:packages
createdb books
export DATABASE_URL=postgres://localhost/books DEV_USER_EMAIL=you@example.com
npm run db:migrate -w @synergy/books-api
npm run db:seed -w @synergy/books-api   # optional demo company for BOOKS_SEED_EMAIL
npm run dev -w @synergy/books-api       # API on :3055
npm run dev -w @synergy/books-web       # web on Vite, proxying /api to :3055
```

## Settings

| Variable | Purpose |
| --- | --- |
| `DATABASE_URL` | Postgres database |
| `REDIS_HOST`, `REDIS_PORT` | Redis for background jobs (default localhost:6379) |
| `ENCRYPTION_KEY` | 64 hex characters; encrypts stored bank and EFTPS credentials and tax numbers (`BOOKS_ENCRYPTION_KEY` in `deploy/.env`) |
| `BOOKS_EFILE_PRODUCTION` | `on` lets an admin take the approved file for a real filing; otherwise only practice filings |
| `BOOKS_SVC_TOKEN` | Shared secret for `/api/svc/*`, and for reading people from HR |
| `HR_INTERNAL_URL` | Where Books reaches HR (default `http://hr:3145`) |
| `BOOKS_COMPANY_NAME` | Name of the company created for the first user |
| `EMAIL_FROM` | Sender for invoices and statements (`BOOKS_EMAIL_FROM` in `deploy/.env`) |
| `PLAID_*`, `YODLEE_*` | Bank linking through Plaid or Yodlee, if you use them |
| `BOOKS_BANK_AI` | AI suggestions for bank lines: `off` (default), `key` or `worker` |
| `BOOKS_BANK_AI_COMPANY` | Id of the one company whose bank lines may go to the AI |
| `BOOKS_AI_PROVIDER`, `BOOKS_AI_API_KEY`, `BOOKS_AI_MODEL`, `BOOKS_AI_BASE_URL` | Model for `key`; the suite's shared AI settings are never used for bank lines |
| `BOOKS_BANK_AI_TOKEN` | Shared secret between Books and the `books-bank-ai` worker |
| `BOOKS_TAX_LIBRARY_URL`, `BOOKS_TAX_LIBRARY_KEY` | Address and key of the tax law library; off until both are set |
| `BOOKS_PAYOUTS_ARE_INCOME` | `yes` suggests service revenue for card payouts; otherwise they wait in review |
| `BOOKS_STRIPE_PAYOUTS_KEY` | Restricted Stripe key (Payouts read, Balance read) used to split card payouts into sales and fees |

Stripe and Square keys for invoice payments are entered per company in the app's settings.

## Bank line suggestions

Every line in review gets a suggested account and how sure it is. Past choices for the same vendor
decide first, then the vendor rules in `bank-categories.ts`, then the AI for what is left. Nothing
posts until someone adds it. Payments to people, health care, transfers, returned items, card
payouts and stores that look personal stay in review and are not sent to the AI.

The AI gets the vendor text with card digits, references, dates and addresses removed, whether money
went in or out, and the account list. It never gets amounts, balances or account numbers.

Once a person has given one vendor the same account three times, Similar charges shows the rest of that
vendor's lines as one group with its count, total and lines, to add together. The number is a setting on
the panel. `vendor-name.ts` matches one vendor written in different ways.
Wires, and transfers sent to or from someone, are matched by the payee's full name. Where the choices differ there
is no group, and lines that look personal, mention health care, were returned or may already be in the
ledger are listed unticked. Undo voids the entries and puts the lines back in review.

A line can also be split across accounts. The parts must add up to the bank amount to the cent, the entry
gets one ledger line per part, and Undo voids the whole entry. The home office share, kept as two areas in
the company's settings, is suggested as a split on bills from the companies listed with it: the company's
part under the bill's account and the rest under the owner's. Those lines stay out of Similar charges, and
changing the share changes only what is still in review. For a 1099, only the parts under expense accounts
count as paid by the company, and a part booked to a wages account is listed as employee pay, which goes on a
W-2. A wages account is the one chosen in payroll settings, or one named for salaries, wages or officer
compensation. A client that sends just the suggested `accountId` gets the suggested split;
`whole: true` puts the full amount under one account.

- `key` calls a model with `BOOKS_AI_API_KEY`. Use this for any company other than the plan's owner.
- `worker` lets the `books-bank-ai` container (`COMPOSE_PROFILES=bank-ai`) fetch the questions and run
  the command line program with no tools, servers or files, signed in with the owner's own plan. The
  sign-in is `CLAUDE_CODE_OAUTH_TOKEN` in `BOOKS_BANK_AI_ENV` (default `/opt/books-bank-ai/.env`).
  When it is signed out or at its limit, lines wait in review.

`node apps/books/api/scripts/score-bank-lines.mjs [dev|test|all] [model] [effort]` scores the rules, and
the AI when a model is given, against the made-up lines in `api/test/bank-lines`.

## Tax library

With `BOOKS_TAX_LIBRARY_URL` and `BOOKS_TAX_LIBRARY_KEY` set, expenses, bank lines and journal lines get a Tax
rule button: how that kind of cost is treated, the law behind it with its date, the proof to keep, and whether a
receipt is attached. `match-rules.ts` fits rules to account names inside Books, so nothing about the company is
sent to get them. Books reads the rules once an hour and keeps the last copy. When the library can't be reached
the panel says so and everything else works as before.

Tax AI then answers from the library instead of the stored tax code: it searches with the question's words,
sends the model the sections found as quoted text, never an amount, and lists only the sections the answer
used. When nothing is found it says so and calls no model. An answer that names no section is marked.

The library answers `GET /ai/rules`, `/ai/search`, `/ai/read` and `/ai/rates` with a bearer key.

## Receipts

The Receipts page puts proof behind bank lines. Each receipt is compared with the bank lines by exact
amount, day, vendor, order number and card; a match is "sure" or "likely", and nothing is attached until
an admin or accountant says so. Attaching never changes the ledger. "No receipt" lists money that left
the bank with nothing behind it. A company purchase paid some other way becomes an expense.

Receipts get in three ways:

- `POST /api/organizations/:id/receipts/import` takes ones gathered elsewhere. Sending the same one twice
  adds it once.
- `POST /api/svc/receipts` with `BOOKS_SVC_TOKEN` takes mail that another program picked out of a mailbox, so
  Books needs no key to it. Send `organizationId`, `mailbox` and up to 25 `items` (`messageId`, `from`,
  `fromName`, `subject`, `text`, `receivedAt`, `files` with `fileName` and `base64`, and `skipped` names).
  Books applies the same rules as below and keeps only receipts and bills. `"done": true` on the last call
  shows on the page when the mailbox was last checked.
- One Microsoft 365 mailbox, read every hour. It is off until `BOOKS_RECEIPTS_COMPANY`,
  `BOOKS_RECEIPTS_MAILBOX`, `BOOKS_RECEIPTS_TENANT_ID`, `BOOKS_RECEIPTS_CLIENT_ID` and
  `BOOKS_RECEIPTS_CLIENT_SECRET` are all set. Limit the app to that one mailbox with role based access control for applications in
  Exchange Online, and do not also grant `Mail.Read` in Entra, which would reach every mailbox. Books
  goes through subjects and senders and opens only mail that looks like a receipt or a bill; replies,
  mail from the company's own people, reminders and anything that mentions a patient are not kept. It
  never moves, marks, answers or deletes mail, and never opens a link in it.

Payment reminders and failed payments are left out. PDFs and photos up to 5 MB are kept, other files are
named in a note. Amounts are read from the text of the mail, not from the PDF, so a mail that only says
"see attached" shows "Not read" until someone fills it in.

## Payroll

People, their dates, approved time off and holidays come from HR (`HR_INTERNAL_URL`, with the
shared `BOOKS_SVC_TOKEN`); someone who isn't in HR can be added by hand. Pay, W-4 answers, state
forms, deductions and bank accounts are kept here, with bank and Social Security numbers encrypted.
Admins change those and approve runs. Accountants can prepare a run and read everything else.

A run goes draft, approved, paid. Paying it posts one journal entry and shows people their pay stub
in HR. It moves no money: **Direct deposit file** is a NACHA PPD file to upload to your bank, refused
while anyone paid by deposit has no bank account. Paid runs also feed the W-2, 941 and 940 figures
under Tax filings.

It works out salary, hourly pay and overtime, federal withholding by the Publication 15-T percentage
method, Social Security and Medicare, FUTA, state unemployment, and state withholding for all 50
states and DC. Federal and North Carolina figures are in for 2026 and 2027; other states still use
2026 figures on 2027 paychecks, and the paycheck says so. The state figures and the publication each
comes from are in `api/src/modules/payroll/lib/state-tables.ts`, with the known gaps.

Not covered: city and county taxes, tips, third-party sick pay, and FUTA credit reduction states.
Check a run against a payroll provider or Publication 15-T before paying real people from it.

## Not done yet

- Consolidation assumes every company is fully owned: there is no minority interest
  yet, and equity translates at the closing rate rather than historical rates.
- Exchange rates are entered by hand on the Consolidation page; there is no rate feed.

- Live bank feeds through Stripe Financial Connections need a separate payments
  service (`PAY_SERVICE_URL`, `PAY_SERVICE_TOKEN`) that is not part of this repo yet.
- The tax advisor answers from the model alone; the tax-code reference corpus it
  was built around is not included.
- Several older modules still use loose types (`as any`) around Prisma results.
