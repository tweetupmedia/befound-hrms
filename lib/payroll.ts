/**
 * Approving and releasing a payroll cycle. Shared by the payroll page and the
 * HR director so both apply the same rules: payroll permission, a different
 * person releases than approved (when anyone else can), payments through Wise
 * when connected, ledger booking once, and an audit entry for each step.
 */
import { db } from '@/lib/db'
import { audit, type Actor } from '@/lib/audit'
import { has, type Principal } from '@/lib/permissions'
import { bookPayroll, recomputeOpenPayroll } from '@/lib/ops'
import { payPayroll } from '@/lib/integrations'
import { soloApprovalOn } from '@/lib/settings'

type Who = Principal & { id: string; name: string }
const actor = (u: Who): Actor => ({ id: u.id, name: u.name })

export async function approvePayrollCycle(id: string, u: Who): Promise<{ ok: string } | { error: string }> {
  if (!has(u, 'finance.pay')) return { error: 'Only people with payroll permission can approve payroll.' }
  await recomputeOpenPayroll()
  const r = await db.payrollCycle.updateMany({ where: { id, status: 'OPEN' }, data: { status: 'APPROVED', approvedBy: u.name, approvedById: u.id, approvedAt: new Date() } })
  if (!r.count) return { error: 'That cycle isn’t open.' }
  const c = await db.payrollCycle.findUniqueOrThrow({ where: { id } })
  await audit({ actor: actor(u), action: 'payroll.approved', area: 'FINANCE', entityType: 'PayrollCycle', entityId: id, summary: `Approved payroll ${c.period}: ${c.headcount} people, USD ${c.totalUsd}` })
  return { ok: 'Approved.' }
}

export async function releasePayrollCycle(id: string, u: Who): Promise<{ ok: string } | { error: string }> {
  if (!has(u, 'finance.pay')) return { error: 'Only people with payroll permission can release payroll.' }
  const c = await db.payrollCycle.findUnique({ where: { id } })
  if (!c || c.status !== 'APPROVED') return { error: 'That cycle isn’t approved.' }
  if (c.approvedById === u.id) {
    const others = (await db.user.findMany({ where: { disabled: false, NOT: { id: u.id } }, select: { role: true, grants: true } })).filter((x) => has(x, 'finance.pay'))
    if (others.length) return { error: 'You approved this payroll, so someone else has to release it.' }
    if (!(await soloApprovalOn())) return { error: 'You approved this payroll and no one else can release it. Give a second person payroll permission under Admin › Access, or turn on small-team approvals there.' }
  }
  let payout
  try { payout = await payPayroll(c) } catch (e) { return { error: e instanceof Error ? e.message : 'Payments failed.' } }
  if (payout.failed?.length) {
    await audit({ actor: actor(u), action: 'payroll.payout_failed', area: 'FINANCE', entityType: 'PayrollCycle', entityId: id, summary: `Payroll ${c.period}: ${payout.note}` })
    return { error: `${payout.note}. Fix these and release again; payments already sent won’t repeat.` }
  }
  const r = await db.payrollCycle.updateMany({ where: { id, status: 'APPROVED' }, data: { status: 'PAID' } })
  if (!r.count) return { error: 'Someone else just released this payroll.' }
  await bookPayroll(id, actor(u))
  await audit({ actor: actor(u), action: 'payroll.released', area: 'FINANCE', entityType: 'PayrollCycle', entityId: id, summary: `Payroll ${c.period} released. ${payout.note}` })
  return { ok: `Released. ${payout.note}.` }
}
