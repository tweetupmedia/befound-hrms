/**
 * Shared operations used by workflows, pages and the HR director: payroll
 * totals, the ledger and app access. Kept free of request context so the seed
 * script can use it too.
 */
import type { Employee } from '@prisma/client'
import { ensureRates } from './fx'
import { db } from './db'
import { audit, type Actor } from './audit'
import { payrollTotals } from './money'
import { todayUtc } from './dates'
import { deprovisionAccount, provisionAccount } from './integrations'

/* ------------------------------------------------------------- payroll */

export async function openCycle() {
  return db.payrollCycle.findFirst({ where: { status: 'OPEN' }, orderBy: { period: 'asc' } })
}

/** Recalculate the open payroll cycle from the people records and approved expenses. */
export async function recomputeOpenPayroll() {
  const cycle = await openCycle()
  if (!cycle) return null
  await ensureRates()
  const [people, expenses] = await Promise.all([
    db.employee.findMany({ select: { status: true, startDate: true, salaryAmount: true, salaryCurrency: true } }),
    db.expenseClaim.aggregate({ where: { status: 'APPROVED', payrollPeriod: cycle.period }, _sum: { amountUsd: true } }),
  ])
  const t = payrollTotals(
    people.map((p) => ({ ...p, salaryAmount: p.salaryAmount == null ? null : Number(p.salaryAmount) })),
    cycle.payDate,
    Number(expenses._sum.amountUsd ?? 0),
  )
  await db.payrollCycle.update({ where: { id: cycle.id }, data: { headcount: t.headcount, totalUsd: t.totalUsd } })
  return { cycle, ...t }
}

/* -------------------------------------------------------------- ledger */

export async function post(e: { debit: string; credit: string; amountUsd: number; memo: string; sourceType: string; sourceId: string; date?: Date }) {
  if (!(e.amountUsd > 0)) return
  await db.ledgerEntry.create({ data: { ...e, date: e.date ?? todayUtc() } })
}

/** Payroll was funded: book salaries and reimbursements, and mark those expenses reimbursed. */
export async function bookPayroll(cycleId: string, actor: Actor) {
  const c = await db.payrollCycle.findUniqueOrThrow({ where: { id: cycleId } })
  const exp = await db.expenseClaim.findMany({ where: { status: 'APPROVED', payrollPeriod: c.period } })
  const reimb = exp.reduce((a, x) => a + Number(x.amountUsd), 0)
  const total = Number(c.totalUsd)
  await post({ debit: 'Salaries and wages', credit: 'Cash', amountUsd: Math.max(total - reimb, 0), memo: `Payroll ${c.period}`, sourceType: 'PayrollCycle', sourceId: c.id })
  await post({ debit: 'Employee expenses', credit: 'Cash', amountUsd: reimb, memo: `Expense reimbursements in ${c.period} payroll`, sourceType: 'PayrollCycle', sourceId: c.id })
  if (exp.length) await db.expenseClaim.updateMany({ where: { id: { in: exp.map((x) => x.id) } }, data: { status: 'REIMBURSED' } })
  await audit({ actor, action: 'payroll.paid', area: 'FINANCE', entityType: 'PayrollCycle', entityId: c.id, summary: `Payroll ${c.period} funded and booked to the ledger` })
}

/* ---------------------------------------------------------- app access */

export const defaultFor = <A extends { defaultFor: string[]; sensitive: boolean }>(apps: A[], department: string): A[] =>
  apps.filter((a) => !a.sensitive && (a.defaultFor.includes('*') || a.defaultFor.some((d) => d.toLowerCase() === department.toLowerCase())))

/**
 * Give someone the standard apps for their department, creating the real
 * account where the app is connected (Google Workspace, Slack).
 */
export async function grantDefaultApps(e: Pick<Employee, 'id' | 'department' | 'name' | 'email'>, by: string) {
  const apps = defaultFor(await db.softwareApp.findMany({ orderBy: { name: 'asc' } }), e.department)
  const granted: string[] = []
  const notes: string[] = []
  for (const a of apps) {
    const cur = await db.appAccess.findUnique({ where: { appId_employeeId: { appId: a.id, employeeId: e.id } } })
    if (cur?.status === 'ACTIVE') continue
    const note = await provisionAccount(a, e)
    if (note) notes.push(note)
    await db.appAccess.upsert({
      where: { appId_employeeId: { appId: a.id, employeeId: e.id } },
      create: { appId: a.id, employeeId: e.id, status: 'ACTIVE', grantedBy: by, grantedAt: new Date(), reason: 'Default for department' },
      update: { status: 'ACTIVE', grantedBy: by, grantedAt: new Date(), revokedAt: null, reason: 'Default for department' },
    })
    granted.push(a.name)
  }
  return { granted, notes }
}

/** Remove one app account, in the connected system first. */
export async function revokeApp(accessId: string) {
  const a = await db.appAccess.findUniqueOrThrow({ where: { id: accessId }, include: { app: true, employee: true } })
  const note = a.status === 'ACTIVE' ? await deprovisionAccount(a.app, a.employee) : null
  await db.appAccess.update({ where: { id: a.id }, data: { status: 'REVOKED', revokedAt: new Date() } })
  return { app: a.app.name, note }
}

export async function revokeAllApps(employeeId: string) {
  const rows = await db.appAccess.findMany({ where: { employeeId, status: { in: ['ACTIVE', 'REQUESTED'] } }, include: { app: true } })
  const names: string[] = []
  const notes: string[] = []
  for (const r of rows) {
    const x = await revokeApp(r.id)
    if (r.status === 'ACTIVE') names.push(x.app)
    if (x.note) notes.push(x.note)
  }
  return { names, notes }
}
