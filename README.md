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

## HR director assistant

`/assistant` is a chat with an AI HR director built on the Claude API (`claude-opus-5-5`, adaptive thinking, medium effort). It works on the app's own data through 21 tools in `lib/agent/tools.ts`:

- **Reads** (run straight away): directory search, profiles, time off, documents (and reading text documents such as policies), workforce numbers, payroll cycles, invoices, tasks.
- **Changes** (always shown as an approval card first, nothing changes until the person clicks Approve): onboard a new hire with a dated checklist, update a profile, offboard someone (disable login, move reports, offboarding tasks), request or decide time off, open, approve and mark payroll paid, write and save documents (offer letters, contracts, policies), add or tick off tasks, post announcements.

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
- `diego@befound.example`: Employee

## Deploy

**Vercel:** the project builds with `pnpm vercel-build`, which runs `prisma migrate deploy` on production builds when `DATABASE_URL` is set (previews skip migrations unless `MIGRATE_ON_PREVIEW=1`). Add a Postgres database (Vercel → Storage, e.g. Neon or AWS Aurora) and make sure it exposes `DATABASE_URL` to the project.

**First admin:** on an empty database, `/login` sends you to `/setup`, which creates the first admin once and then locks itself. From a terminal you can also run `pnpm tsx scripts/create-admin.ts you@yourcompany.com "Your Name"`.

**Don't run the seed in production**; it wipes the database.

## Checks

`pnpm lint`, `pnpm typecheck`, `pnpm test` and `pnpm build` run in CI on every pull request.

## Prototype

`prototype/index.html` is the original single-file click-through design. `assets/brand/` holds the logo files.
