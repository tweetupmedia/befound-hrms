/**
 * Sample data for a fresh database. Safe to re-run: it wipes and recreates everything.
 * Logins (password from SEED_PASSWORD, default "befound-demo"):
 *   admin@befound.example     – Admin
 *   amara@befound.example     – Manager (Head of People)
 *   diego@befound.example     – Employee
 */
import { PrismaClient, type HireType, type EmployeeStatus } from '@prisma/client'
import bcrypt from 'bcryptjs'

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
      { email: 'diego@befound.example', name: 'Diego Alvarez', role: 'EMPLOYEE', passwordHash: pw, employeeId: ids.diego },
    ],
  })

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

  console.log('Seeded. Logins: admin@befound.example, amara@befound.example, diego@befound.example')
}

main().finally(() => db.$disconnect())
