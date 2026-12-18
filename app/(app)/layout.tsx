import { Shell } from '@/components/shell'
import { ensureRates } from '@/lib/fx'
import { NAV, type NavGroup } from '@/components/nav'
import { can, requireUser } from '@/lib/auth'
import { db } from '@/lib/db'
import { daysAgo, fmtDate, todayUtc } from '@/lib/dates'
import { label } from '@/lib/format'
import { has } from '@/lib/permissions'
import { actorOf } from '@/lib/audit'
import { inboxFor, sweepDue } from '@/lib/workflow/engine'
import { logout } from './actions'

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const me = await requireUser()
  const allowed = (x: { min?: Parameters<typeof can>[1]; cap?: Parameters<typeof has>[1] }) => (!x.min || can(me, x.min)) && (!x.cap || has(me, x.cap))
  const nav: NavGroup[] = NAV.filter(allowed)
    .map((g) => ({ ...g, kids: g.kids?.filter(allowed) }))
    .filter((g) => g.href || g.kids?.length)

  // Run any automatic workflow steps that were scheduled for today (e.g. a leaver's access removal).
  await Promise.all([sweepDue(actorOf(me)), ensureRates()])
  const notes: { text: string; when: string; href: string }[] = []
  const waiting = (await inboxFor(me, 50)).length
  if (waiting) notes.push({ text: `${waiting} approval${waiting > 1 ? 's or tasks are' : ' or task is'} waiting for you`, when: 'Now', href: '/approvals' })
  if (can(me, 'MANAGER')) {
    const pending = await db.leaveRequest.count({
      where: { status: 'PENDING', ...(can(me, 'ADMIN') ? {} : { employee: { managerId: me.employeeId ?? '-' } }) },
    })
    if (pending) notes.push({ text: `${pending} time-off request${pending > 1 ? 's' : ''} waiting for you`, when: 'Now', href: '/time-off' })
  }
  if (has(me, 'finance.pay')) {
    const overdue = await db.invoice.count({ where: { status: 'DUE', dueDate: { lt: todayUtc() } } })
    if (overdue) notes.push({ text: `${overdue} invoice${overdue > 1 ? 's are' : ' is'} overdue`, when: 'Today', href: '/invoices' })
    const open = await db.payrollCycle.findFirst({ where: { status: 'OPEN' }, orderBy: { period: 'desc' } })
    if (open) notes.push({ text: `Payroll cut-off is ${fmtDate(open.cutoffDate, { year: false })}`, when: 'Upcoming', href: '/payroll' })
  }
  if (me.employeeId) {
    const decided = await db.leaveRequest.findMany({
      where: { employeeId: me.employeeId, status: { not: 'PENDING' }, decidedAt: { gte: daysAgo(14) } },
      orderBy: { decidedAt: 'desc' }, take: 3,
    })
    for (const l of decided) notes.push({ text: `Your ${label(l.kind).toLowerCase()} was ${label(l.status).toLowerCase()}`, when: fmtDate(l.decidedAt!), href: '/time-off' })
  }

  return (
    <Shell nav={nav} user={{ name: me.name, role: label(me.role) }} notes={notes} logout={logout}>
      {children}
    </Shell>
  )
}
