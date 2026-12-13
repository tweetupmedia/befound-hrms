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

Sidebar items under `/m/...` (benefits, ATS, compensation, IT and so on) are placeholders for the next modules.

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

Works on Vercel or any Node host. Set `DATABASE_URL` (Neon, Supabase, Vercel Postgres or RDS), run `pnpm exec prisma migrate deploy` once per release, and **don't run the seed in production**. Create the first real admin with:

```bash
pnpm tsx scripts/create-admin.ts you@yourcompany.com "Your Name"
```

## Checks

`pnpm lint`, `pnpm typecheck`, `pnpm test` and `pnpm build` run in CI on every pull request.

## Prototype

`prototype/index.html` is the original single-file click-through design. `assets/brand/` holds the logo files.
