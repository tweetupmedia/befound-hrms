/**
 * Sample data for a fresh database. Safe to re-run: it wipes and recreates everything.
 * Logins (password from SEED_PASSWORD, default "befound-demo"):
 *   admin@befound.example     – Admin
 *   amara@befound.example     – Manager (Head of People)
 *   priya@befound.example     – Manager with finance approver permissions
 *   diego@befound.example     – Employee
 * It also starts real workflows (onboarding, an expense, a bill, a vendor bank
 * change, an access request) through the same event code the app uses.
 */
import { PrismaClient, type HireType, type EmployeeStatus } from '@prisma/client'
import bcrypt from 'bcryptjs'
import { emit } from '../lib/events'
import { recomputeOpenPayroll } from '../lib/ops'
import { toUsd, expensePolicy } from '../lib/money'

const db = new PrismaClient()
const DAY = 86_400_000
const today = new Date(Date.UTC(new Date().getUTCFullYear(), new Date().getUTCMonth(), new Date().getUTCDate()))
const rel = (days: number) => new Date(today.getTime() + days * DAY)
const d = (s: string) => new Date(s + 'T00:00:00Z')

type P = [key: string, name: string, title: string, dept: string, country: string, type: HireType, status: EmployeeStatus, start: Date, mgr: string | null, amount: number, cur: string]
const PEOPLE: P[] = [
  ['amara', 'Amara Okafor', 'Head of People', 'People', 'Nigeria', 'EOR', 'ACTIVE', d('2024-03-04'), null, 2400000, 'NGN'],
  ['lukas', 'Lukas Brenner', 'Engineering Lead', 'Engineering', 'Germany', 'EOR', 'ACTIVE', d('2023-11-13'), null, 7800, 'EUR'],
  ['priya', 'Priya Nair', 'Finance Manager', 'Finance', 'India', 'EMPLOYEE', 'ACTIVE', d('2024-06-01'), null, 310000, 'INR'],
  ['oliver', 'Oliver Grant', 'Account Executive', 'Sales', 'United Kingdom', 'EMPLOYEE', 'ACTIVE', d('2024-01-08'), null, 5100, 'GBP'],
  ['diego', 'Diego Alvarez', 'Backend Engineer', 'Engineering', 'Mexico', 'CONTRACTOR', 'ACTIVE', d('2024-09-16'), 'lukas', 5200, 'USD'],
  ['hana', 'Hana Kobayashi', 'Product Designer', 'Engineering', 'Japan', 'EOR', 'ONBOARDING', rel(23), 'lukas', 620000, 'JPY'],
  ['jack', 'Jack Thompson', 'Frontend Engineer', 'Engineering', 'Australia', 'CONTRACTOR', 'ACTIVE', d('2026-04-14'), 'lukas', 9400, 'AUD'],
  ['tomas', 'Tomás Silva', 'Payroll Specialist', 'Finance', 'Portugal', 'EOR', 'ACTIVE', d('2025-02-10'), 'priya', 3900, 'EUR'],
  ['wei', 'Wei Zhang', 'Data Analyst', 'Finance', 'Singapore', 'EOR', 'ACTIVE', d('2025-08-04'), 'priya', 6200, 'SGD'],
  ['grace', 'Grace Mensah', 'Recruiter', 'People', 'Ghana', 'CONTRACTOR', 'ACTIVE', d('2025-05-19'), 'amara', 2800, 'USD'],
  ['fatima', 'Fatima Zahra', 'HR Generalist', 'People', 'Morocco', 'EOR', 'ACTIVE', d('2025-10-01'), 'amara', 21000, 'MAD'],
  ['sofia', 'Sofia Rossi', 'Customer Success', 'Sales', 'Italy', 'EOR', 'INVITED', rel(30), 'oliver', 3600, 'EUR'],
]

async function main() {
  await db.$transaction([
    db.auditEvent.deleteMany(), db.workflowRun.deleteMany(), db.ledgerEntry.deleteMany(), db.appAccess.deleteMany(),
    db.softwareApp.deleteMany(), db.asset.deleteMany(), db.bill.deleteMany(), db.vendor.deleteMany(), db.expenseClaim.deleteMany(),
    db.budget.deleteMany(), db.externalLink.deleteMany(), db.loginAttempt.deleteMany(), db.orgSetting.deleteMany(),
    db.session.deleteMany(), db.user.deleteMany(), db.document.deleteMany(), db.leaveRequest.deleteMany(),
    db.employee.deleteMany(), db.payrollCycle.deleteMany(), db.invoice.deleteMany(), db.task.deleteMany(),
    db.announcement.deleteMany(),
  ])

  const ids: Record<string, string> = {}
  for (const [key, name, title, department, country, hireType, status, startDate, mgr, amount, cur] of PEOPLE) {
    const e = await db.employee.create({
      data: {
        name, title, department, country, hireType, status, startDate,
        email: `${key}@befound.example`, salaryAmount: amount, salaryCurrency: cur,
        managerId: mgr ? ids[mgr] : null,
      },
    })
    ids[key] = e.id
  }

  const pw = await bcrypt.hash(process.env.SEED_PASSWORD ?? 'befound-demo', 12)
  await db.user.createMany({
    data: [
      { email: 'admin@befound.example', name: 'Sam Rivera', role: 'ADMIN', passwordHash: pw },
      { email: 'amara@befound.example', name: 'Amara Okafor', role: 'MANAGER', passwordHash: pw, employeeId: ids.amara },
      { email: 'priya@befound.example', name: 'Priya Nair', role: 'MANAGER', passwordHash: pw, employeeId: ids.priya, grants: ['finance.view', 'finance.approve'] },
      { email: 'diego@befound.example', name: 'Diego Alvarez', role: 'EMPLOYEE', passwordHash: pw, employeeId: ids.diego },
    ],
  })
  const admin = await db.user.findUniqueOrThrow({ where: { email: 'admin@befound.example' } })
  const amaraUser = await db.user.findUniqueOrThrow({ where: { email: 'amara@befound.example' } })
  const diegoUser = await db.user.findUniqueOrThrow({ where: { email: 'diego@befound.example' } })
  const asActor = (u: { id: string; name: string }) => ({ id: u.id, name: u.name })

  await db.leaveRequest.createMany({
    data: [
      { employeeId: ids.diego, kind: 'VACATION', startDate: rel(9), endDate: rel(18), days: 8, status: 'PENDING', note: 'End-of-year trip' },
      { employeeId: ids.wei, kind: 'SICK', startDate: rel(1), endDate: rel(2), days: 2, status: 'PENDING' },
      { employeeId: ids.tomas, kind: 'VACATION', startDate: rel(5), endDate: rel(6), days: 2, status: 'APPROVED', decidedBy: 'Sam Rivera' },
      { employeeId: ids.oliver, kind: 'PARENTAL', startDate: rel(50), endDate: rel(140), days: 65, status: 'APPROVED', decidedBy: 'Sam Rivera' },
      { employeeId: ids.fatima, kind: 'PERSONAL', startDate: rel(-1), endDate: rel(-1), days: 1, status: 'REJECTED', decidedBy: 'Amara Okafor' },
    ],
  })

  const month = (offset: number) => {
    const m = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth() + offset, 1))
    return { period: m.toISOString().slice(0, 7), y: m.getUTCFullYear(), mo: m.getUTCMonth() }
  }
  const cycles = [0, -1, -2, -3].map((o, i) => {
    const { period, y, mo } = month(o)
    return {
      period,
      cutoffDate: new Date(Date.UTC(y, mo, 18)),
      payDate: new Date(Date.UTC(y, mo, 28)),
      headcount: i < 2 ? 10 : 9,
      totalUsd: [61480, 60920, 56310, 55870][i],
      status: i === 0 ? ('OPEN' as const) : ('PAID' as const),
    }
  })
  await db.payrollCycle.createMany({ data: cycles })

  const cur = month(0).period.replace('-', '')
  const prev = month(-1).period.replace('-', '')
  await db.invoice.createMany({
    data: [
      { number: `BF-${cur}-04`, description: 'EOR fees · this month', amountUsd: 5990, dueDate: rel(7), status: 'DUE' },
      { number: `BF-${cur}-03`, description: 'Contractor payments · this month', amountUsd: 17400, dueDate: rel(5), status: 'DUE' },
      { number: `BF-${cur}-01`, description: 'Device shipment · Japan', amountUsd: 1240, dueDate: rel(-8), status: 'DUE' },
      { number: `BF-${prev}-02`, description: 'EOR fees · last month', amountUsd: 5990, dueDate: rel(-23), status: 'PAID', paidAt: rel(-24) },
      { number: `BF-${prev}-01`, description: 'Contractor payments · last month', amountUsd: 16850, dueDate: rel(-25), status: 'PAID', paidAt: rel(-26) },
    ],
  })

  await db.task.createMany({
    data: [
      { title: 'Sign Hana Kobayashi’s employment agreement', detail: 'Onboarding', href: `/people/${ids.hana}`, dueDate: rel(-2) },
      { title: 'Review this month’s payroll before cut-off', detail: 'Payroll', href: '/payroll', dueDate: cycles[0].cutoffDate },
      { title: 'Send Sofia Rossi her onboarding pack', detail: 'Onboarding', href: `/people/${ids.sofia}`, dueDate: rel(3) },
    ],
  })

  await db.announcement.create({
    data: {
      title: 'Scheduled maintenance on 25 December',
      body: 'We’re upgrading the Befound platform on 25 December, between 5 AM and 11 AM UTC. Payroll and invoices stay read-only during that window; everything else works as normal.',
    },
  })

  const pdf = Buffer.from('%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj 2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj 3 0 obj<</Type/Page/MediaBox[0 0 612 792]/Parent 2 0 R>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n')
  await db.document.createMany({
    data: [
      { name: 'Employee handbook.pdf', kind: 'POLICY', mimeType: 'application/pdf', size: pdf.length, data: pdf },
      { name: 'Remote work policy.pdf', kind: 'POLICY', mimeType: 'application/pdf', size: pdf.length, data: pdf },
      { name: 'Employment agreement.pdf', kind: 'CONTRACT', mimeType: 'application/pdf', size: pdf.length, data: pdf, employeeId: ids.hana },
      { name: 'Contractor agreement.pdf', kind: 'CONTRACT', mimeType: 'application/pdf', size: pdf.length, data: pdf, employeeId: ids.diego },
    ],
  })

  /* ---------------- IT: apps and devices ---------------- */
  const apps: [string, string, number, string[], boolean][] = [
    ['Google Workspace', 'Email and docs', 12, ['*'], false],
    ['Slack', 'Chat', 8.75, ['*'], false],
    ['1Password', 'Passwords', 8, ['*'], false],
    ['GitHub', 'Code', 21, ['Engineering'], false],
    ['Figma', 'Design', 15, ['Engineering'], false],
    ['HubSpot', 'CRM', 90, ['Sales'], false],
    ['Xero', 'Accounting', 0, ['Finance'], false],
    ['AWS console (admin)', 'Infrastructure', 0, [], true],
    ['Bank portal', 'Payments', 0, [], true],
  ]
  const providerOf: Record<string, string> = { 'Google Workspace': 'google', Slack: 'slack' }
  for (const [name, category, seatCostUsd, defaultFor, sensitive] of apps) await db.softwareApp.create({ data: { name, category, seatCostUsd, defaultFor, sensitive, provider: providerOf[name] ?? null } })
  const appRows = await db.softwareApp.findMany()
  for (const [key, , , dept, , , status] of PEOPLE) {
    if (status !== 'ACTIVE') continue
    for (const a of appRows.filter((x) => !x.sensitive && (x.defaultFor.includes('*') || x.defaultFor.includes(dept)))) {
      await db.appAccess.create({ data: { appId: a.id, employeeId: ids[key], status: 'ACTIVE', grantedBy: 'Initial import', grantedAt: rel(-90), reason: 'Default for department' } })
    }
  }
  const bank = appRows.find((a) => a.name === 'Bank portal')!
  await db.appAccess.create({ data: { appId: bank.id, employeeId: ids.priya, status: 'ACTIVE', grantedBy: 'Sam Rivera', grantedAt: rel(-200) } })

  const laptops: [string, string, string | null][] = [
    ['BF-LT-001', 'MacBook Pro 14 M4', 'lukas'], ['BF-LT-002', 'MacBook Pro 14 M4', 'diego'], ['BF-LT-003', 'MacBook Air 13 M4', 'priya'],
    ['BF-LT-004', 'MacBook Air 13 M4', 'oliver'], ['BF-LT-005', 'ThinkPad X1 Carbon', 'amara'], ['BF-LT-006', 'MacBook Pro 14 M4', 'jack'],
    ['BF-LT-007', 'MacBook Air 13 M4', null], ['BF-LT-008', 'ThinkPad X1 Carbon', null],
  ]
  for (const [tag, model, who] of laptops) {
    await db.asset.create({ data: { tag, kind: 'LAPTOP', model, costUsd: model.startsWith('MacBook Pro') ? 1999 : 1299, status: who ? 'ASSIGNED' : 'IN_STOCK', employeeId: who ? ids[who] : null } })
  }
  await db.asset.create({ data: { tag: 'BF-MN-001', kind: 'MONITOR', model: 'Dell U2724D', costUsd: 449, status: 'ASSIGNED', employeeId: ids.lukas } })

  /* ---------------- finance ---------------- */
  const year = today.getUTCFullYear()
  await db.budget.createMany({
    data: [['Engineering', 620000], ['Finance', 220000], ['People', 90000], ['Sales', 160000]].map(([department, amountUsd]) => ({ department: department as string, year, amountUsd: amountUsd as number })),
  })
  const vendors = [
    { name: 'Northwind Workspace', email: 'billing@northwind.example', account: 'Rent and utilities', bankLast4: '4417', bankVerified: true },
    { name: 'Lumen Legal LLP', email: 'accounts@lumenlegal.example', account: 'Professional services', bankLast4: '0921', bankVerified: true },
    { name: 'Brightpath Recruiting', email: 'ar@brightpath.example', account: 'Recruiting', bankLast4: '7730', bankVerified: true },
  ]
  for (const v of vendors) await db.vendor.create({ data: v })
  const vid = Object.fromEntries((await db.vendor.findMany()).map((v) => [v.name, v.id]))

  // Earlier paid payroll and invoices, so the ledger has history.
  const paidCycles = await db.payrollCycle.findMany({ where: { status: 'PAID' } })
  for (const c of paidCycles) await db.ledgerEntry.create({ data: { date: c.payDate, debit: 'Salaries and wages', credit: 'Cash', amountUsd: c.totalUsd, memo: `Payroll ${c.period}`, sourceType: 'PayrollCycle', sourceId: c.id } })
  for (const i of await db.invoice.findMany({ where: { status: 'PAID' } })) await db.ledgerEntry.create({ data: { date: i.paidAt ?? i.dueDate, debit: 'EOR and contractor services', credit: 'Cash', amountUsd: i.amountUsd, memo: `Invoice ${i.number}`, sourceType: 'Invoice', sourceId: i.id } })
  const paidBill = await db.bill.create({ data: { vendorId: vid['Northwind Workspace'], number: `NW-${prev}`, description: 'Coworking desks, last month', amountUsd: 2400, dueDate: rel(-20), status: 'PAID', paidAt: rel(-21) } })
  await db.ledgerEntry.create({ data: { date: rel(-21), debit: 'Rent and utilities', credit: 'Cash', amountUsd: 2400, memo: `Northwind Workspace ${paidBill.number}`, sourceType: 'Bill', sourceId: paidBill.id } })

  /* ---------------- live workflows, through the real event code ---------------- */
  await emit({ type: 'employee.hired', employeeId: ids.hana }, asActor(amaraUser))
  await emit({ type: 'employee.hired', employeeId: ids.sofia }, asActor(amaraUser))

  const claims: [string, string, number, string, Date][] = [
    ['Travel', 'Flight to Berlin for the engineering offsite', 640, 'USD', rel(-6)],
    ['Meals', 'Team dinner with a client', 180, 'USD', rel(-3)],
  ]
  for (const [category, description, amount, currency, spentOn] of claims) {
    const usdv = toUsd(amount, currency)!
    const c = await db.expenseClaim.create({ data: { employeeId: ids.diego, category, description, amount, currency, amountUsd: usdv, spentOn, overPolicy: expensePolicy(category, usdv).over } })
    await emit({ type: 'expense.submitted', claimId: c.id }, asActor(diegoUser))
  }

  const bill = await db.bill.create({ data: { vendorId: vid['Lumen Legal LLP'], number: 'LL-2291', description: 'Employment contract review, Japan and Italy', amountUsd: 3150, dueDate: rel(10) } })
  await emit({ type: 'bill.received', billId: bill.id }, asActor(admin))
  const bill2 = await db.bill.create({ data: { vendorId: vid['Brightpath Recruiting'], number: 'BR-118', description: 'Placement fee, Product Designer', amountUsd: 9800, dueDate: rel(14) } })
  await emit({ type: 'bill.received', billId: bill2.id }, asActor(admin))
  await emit({ type: 'vendor.bank_change_requested', vendorId: vid['Brightpath Recruiting'], last4: '5582' }, asActor(admin))

  const aws = appRows.find((a) => a.name === 'AWS console (admin)')!
  await emit({ type: 'access.requested', employeeId: ids.diego, appId: aws.id, reason: 'On-call for the payments service' }, asActor(diegoUser))

  await recomputeOpenPayroll()

  console.log('Seeded. Logins: admin@, amara@, priya@ and diego@befound.example')
}

main()
  .then(async () => { await db.$disconnect(); process.exit(0) }) // the shared app client (lib/db) keeps the process alive otherwise
  .catch(async (e) => { console.error(e); await db.$disconnect(); process.exit(1) })
