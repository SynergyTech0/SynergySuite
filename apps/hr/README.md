# Synergy HR

People records, org chart, time off, and onboarding checklists, on the suite sign-in. It is the suite's Dynamics 365 Human Resources equivalent and replaces the former People add-on: it uses the same `people` database and extends its tables in place, so existing employees and time-off requests carry over.

Runs on port 3145 (`npm run dev -w apps/hr`). Needs `DATABASE_URL`; tables are created on first request.

## Who sees what

| Role | Set by | Can |
|---|---|---|
| Everyone | signed in | See the directory and org chart, edit their own contact details, ask for time off, see their own balances, tasks and pay stubs |
| Manager | being someone's `manager` | Also see their team's (all levels below) records, approve their time off and tick their checklist tasks |
| HR admin | `HR_ADMIN_EMAILS` (else `ADMIN_EMAILS`; the deploy also reads `PEOPLE_ADMIN_EMAILS`) | Add and edit everyone, HR notes, holidays, checklist templates, all time off |

Every change to a record goes in the audit log (`GET /api/audit`, HR admins).

## Payroll

Payroll is in Books (see `apps/books/README.md`). HR keeps the people, their dates, time off and holidays, and Books reads them from HR over `/api/svc/payroll/*` with the shared `BOOKS_SVC_TOKEN`. People see their own pay stubs and W-2 copies on Home here; HR asks Books for them and stores none of it.

An install that ran payroll in HR before this change keeps those tables in the `people` database, and the Admin center can still export old paychecks. Pay details and bank accounts are entered again in Books.

## Settings

| Variable | Meaning |
|---|---|
| `DATABASE_URL` | Postgres; the deploy uses the `people` database |
| `HR_ADMIN_EMAILS` | Comma-separated admins (see above) |
| `BOOKS_SVC_TOKEN`, `BOOKS_INTERNAL_URL` | Lets Books read people and time off, and shows people their pay stubs and W-2s from Books |
| `COMPLIANCE_TOKEN` | Lets the Admin center search and export employees, time off and paychecks |

## Tests

`TEST_DATABASE_URL=postgres://... npm test -w apps/hr` from the repository root. The integration tests create and drop their own `<database>_hr`.
