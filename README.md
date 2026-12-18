# Befound HRMS

Befound's in-house HR, payroll and EOR operations platform.

**Stack:** Next.js 16 (App Router, server actions) · PostgreSQL · Prisma 6 · plain CSS in the Befound brand (forest `#153b35`, green `#176c58`, mint `#e7f2eb`, Instrument Sans).

## What works today

| Area | What you can do |
| --- | --- |
| Sign in | Email and password, 14-day sessions in the database, httpOnly cookie |
| Roles | **Admin** (everything), **Manager** (people, approvals for their reports, documents), **Employee** (own time off and documents, directory) |
| Home | Announcements, finance overview, payroll status, time-off approvals, tasks, people tracker |
| Directory | Search and filter, profiles, add and edit people, manager links, salary (admins only), optional login for new people |
| Org chart | Built from manager links |
| Time off | Request (working days counted Mon–Fri, overlaps blocked), approve or decline |
| Payroll | Cycles with approve → mark funded |
| Invoices | Outstanding and overdue totals, mark paid |
| Documents | Upload up to 5 MB, stored in Postgres, permission-checked download |
| Search | ⌘K across people and pages |
| HR director | An AI assistant (Claude) that runs people operations end to end from a chat: onboarding, directory changes, time off, payroll cycles, documents, offboarding and HR questions. See below. |

Sidebar items under `/m/...` (benefits, ATS, compensation, IT and so on) are placeholders for the next modules.

## One platform for HR, finance and IT

Everything sits on one shared foundation instead of separate modules:

- **One record.** People, pay, devices, app accounts, expenses and bills all hang off the same employee and org data.
- **One login and permission system** (`lib/permissions.ts`). Roles give the basics; admins can grant extra permissions (finance approver, payroll releaser, IT owner, audit reader) under Admin › Access and permissions.
- **One audit trail** (`lib/audit.ts`, Admin › Audit log). Every change to people, money and access, and every workflow step, is recorded.
- **One workflow engine** (`lib/workflow/`). Business events (`lib/events.ts`) start workflows whose steps belong to HR, finance or IT. Rule-based steps run automatically; money, access and final decisions wait for a named person under **Approvals**.

| Event | What happens |
| --- | --- |
| New hire | HR record opened, contract and first-week tasks for HR, finance approves pay, added to payroll, standard app accounts created, laptop reserved and shipped, marked active on the start date |
| Offboarding | Reports moved, finance approves final pay, exit conversation, on the last day app access and the login are revoked, equipment return requested and confirmed, removed from payroll |
| Team change | New department's standard apps added, IT reviews leftover access |
| Pay change | Never applied directly: a finance approver (not the requester) approves, then payroll updates |
| Expense | Policy check, manager approves, finance too if over the limit, reimbursed with the next payroll |
| Vendor bank details | Payments held, call-back task, second-person approval |
| Bill | Duplicate and vendor check, finance approves, a second person releases payment, posted to the ledger |
| Access request | Standard apps granted at once, sensitive ones need IT approval |

Finance pages: Expenses, Bills and vendors, Budgets (run-rate cost per department vs budget), General ledger (posted automatically when payroll, bills and invoices are paid). IT pages: Apps and access, Devices.

Four-eyes rule: on pay changes, vendor bank changes, payment release and payroll release, the person who started it can't approve it. If nobody else has the permission the step waits, unless an admin turns on **small-team approvals** (Admin › Access), which lets the requester approve and records that in the audit log.

Permission changes: taking access away (or turning a login off) applies at once. Giving someone more access starts an approval that another admin must approve; while there is only one admin, the change applies straight away so the second admin can be added.

Exchange rates: daily live rates from [ExchangeRate-API](https://www.exchangerate-api.com) (free, no key) are stored in `FxRate` and used for every USD conversion; any currency without a live rate falls back to the planning rates in `lib/money.ts`. `FX_LIVE=false` turns fetching off.

Accounting export: General ledger › Export downloads a journal CSV for QuickBooks Online or Xero. Map Befound account names to your chart of accounts with `ACCOUNTING_ACCOUNT_CODES` (JSON).

Sign-in limit: five wrong passwords for one email, or thirty from one address, within 15 minutes lock sign-in for that email or address for the rest of the window. Lockouts are in the audit log.

## Outside connections

Admin › Integrations shows each one, which environment variables are set or missing, and a Test connection button. Without keys, a step does nothing outside Befound and its note says what to do by hand; approvals are the same either way. Every outside record (account, signature request, transfer) is saved so a retry never repeats it.

| Service | What it does | Keys |
| --- | --- | --- |
| Google Workspace | Creates accounts for new hires (random password, change at first sign-in) and suspends them on a leaver's last day. Only for work emails on `GOOGLE_DOMAIN`. | `GOOGLE_SERVICE_ACCOUNT_EMAIL`, `GOOGLE_SERVICE_ACCOUNT_KEY`, `GOOGLE_ADMIN_EMAIL`, `GOOGLE_DOMAIN` |
| Slack | Creates and deactivates accounts via SCIM. Needs Business+ or Enterprise Grid. | `SLACK_SCIM_TOKEN` |
| Dropbox Sign | Sends the contract uploaded under Documents for signature when onboarding starts, then files the signed PDF. Test mode until `DROPBOX_SIGN_TEST_MODE=false`. | `DROPBOX_SIGN_API_KEY` |
| Wise Business | Pays a bill when the second approver releases it, and on payroll release pays contractors and expense reimbursements to their Wise recipient. EOR and employee salaries stay with your EOR or payroll provider. Sandbox until `WISE_ENV=production`; transfers wait for someone to fund them in Wise unless `WISE_AUTO_FUND=true`. | `WISE_API_TOKEN`, `WISE_PROFILE_ID` |

**Daily run** at 05:00 UTC through Vercel Cron (`vercel.json` → `/api/cron`): scheduled steps (a hire activated on their start date, a leaver's access removed on their last day), exchange rates, a re-check of contracts out for signature, and clean-up of old sign-in attempts. Set `CRON_SECRET` in Vercel so the run is allowed; without it scheduled steps only run when someone opens Befound.

**Signed contracts:** set the Dropbox Sign account callback to `https://<your Befound address>/api/webhooks/dropbox-sign`. Events are verified with your API key; when everyone has signed, the onboarding step completes and the signed PDF is filed at once.

**Alerts:** when an approval or task starts waiting, or a step fails, Befound emails everyone who can act (Resend: `RESEND_API_KEY`, `ALERT_EMAIL_FROM`) and/or posts to a Slack channel (`SLACK_ALERT_WEBHOOK_URL`). `APP_URL` makes the messages link to the step. Each is optional; one alert per step.

Which apps create real accounts is set per app under IT › Apps and access (Account system). Wise recipient ids are stored on vendors and people; changing one goes through the same approval as a bank or pay change.

## HR director assistant

`/assistant` is a chat with an AI HR director built on the Claude API (`claude-opus-5-5`, adaptive thinking, medium effort). It works on the app's own data through 21 tools in `lib/agent/tools.ts`:

- **Reads** (run straight away): directory search, profiles, time off, documents (and reading text documents such as policies), workforce numbers, payroll cycles, invoices, tasks.
- **Changes** (always shown as an approval card first, nothing changes until the person clicks Approve): onboard a new hire with a dated checklist, update a profile, offboard someone (disable login, move reports, offboarding tasks), request or decide time off, open, approve and release payroll (same rules as the payroll page: a second person releases, Wise pays when connected), write and save documents (offer letters, contracts, policies), add or tick off tasks, post announcements.

**Roles:** the assistant only gets the tools the signed-in person's role allows (employees 6, managers 14, admins 21), and every tool checks permissions again when it runs, using the same rules as the pages (pay is admin-only; employees only see and request their own time off and documents; managers decide their own reports' time off).

**How it runs:** `app/api/agent/route.ts` → `lib/agent/agent.ts` (system prompt, Claude call, saving) → `lib/agent/loop.ts` (tool loop, stops at the first change and waits for approval). Conversations are stored per user in the `AgentConversation` table, with the API messages kept exactly as returned so they replay correctly. A double-click or second tab can't run the same change twice. On a safety decline the API falls back to another model automatically (`fallbacks: "default"`).

**Setup:** add `ANTHROPIC_API_KEY` to the environment (Vercel → Settings → Environment Variables) and redeploy. Without it the page shows a setup notice. `AGENT_MODEL` overrides the model. The route allows up to 300 seconds per turn.

## Run locally

```bash
cp .env.example .env            # point DATABASE_URL at a Postgres database
pnpm install
pnpm exec prisma migrate deploy
pnpm db:seed                    # sample data (wipes the database)
pnpm dev
```

Sample logins after seeding (password `befound-demo`, or `SEED_PASSWORD` if set):

- `admin@befound.example`: Admin
- `amara@befound.example`: Manager
- `priya@befound.example`: Manager with finance approver permissions
- `diego@befound.example`: Employee

## Deploy

**Vercel:** the project builds with `pnpm vercel-build`, which runs `prisma migrate deploy` on production builds when `DATABASE_URL` is set (previews skip migrations unless `MIGRATE_ON_PREVIEW=1`). Add a Postgres database (Vercel → Storage, e.g. Neon or AWS Aurora) and make sure it exposes `DATABASE_URL` to the project.

**First admin:** on an empty database, `/login` sends you to `/setup`, which creates the first admin once and then locks itself. From a terminal you can also run `pnpm tsx scripts/create-admin.ts you@yourcompany.com "Your Name"`.

**Don't run the seed in production**; it wipes the database.

## Checks

`pnpm lint`, `pnpm typecheck`, `pnpm test` and `pnpm build` run in CI on every pull request.

## Prototype

`prototype/index.html` is the original single-file click-through design. `assets/brand/` holds the logo files.
