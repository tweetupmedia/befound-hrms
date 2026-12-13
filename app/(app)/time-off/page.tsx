import { Tag } from '@/components/tag'
import { Who } from '@/components/avatar'
import { can, requireUser } from '@/lib/auth'
import { db } from '@/lib/db'
import { fmtDate } from '@/lib/dates'
import { label } from '@/lib/format'
import { decideLeave } from '../actions'
import { RequestForm } from './request-form'

export const metadata = { title: 'Time off' }

export default async function TimeOff() {
  const me = await requireUser()
  const isMgr = can(me, 'MANAGER')
  const isAdmin = can(me, 'ADMIN')
  const where = isAdmin ? {} : isMgr
    ? { OR: [{ employee: { managerId: me.employeeId ?? '-' } }, { employeeId: me.employeeId ?? '-' }] }
    : { employeeId: me.employeeId ?? '-' }
  const [rows, people] = await Promise.all([
    db.leaveRequest.findMany({ where, include: { employee: true }, orderBy: [{ status: 'asc' }, { startDate: 'desc' }] }),
    isMgr ? db.employee.findMany({ where: { status: { not: 'OFFBOARDED' } }, select: { id: true, name: true }, orderBy: { name: 'asc' } }) : null,
  ])
  const n = (s: string) => rows.filter((r) => r.status === s)
  const canDecide = (managerId: string | null) => isAdmin || (isMgr && managerId === me.employeeId)

  return (
    <>
      <div className="head"><h1>Time off</h1></div>
      <div className="stats">
        <div className="kpi"><b>{n('PENDING').length}</b><span>Waiting for approval</span></div>
        <div className="kpi"><b>{n('APPROVED').length}</b><span>Approved</span></div>
        <div className="kpi"><b>{n('APPROVED').reduce((a, l) => a + l.days, 0)}</b><span>Working days booked</span></div>
        <div className="kpi"><b>{n('REJECTED').length}</b><span>Declined</span></div>
      </div>
      <div className="grid" style={{ gridTemplateColumns: 'minmax(0,2fr) minmax(0,1fr)' }}>
        <div className="card scroll">
          <table className="stack">
            <thead><tr><th>Person</th><th>Type</th><th>Dates</th><th>Days</th><th>Status</th><th></th></tr></thead>
            <tbody>
              {rows.length ? rows.map((l) => (
                <tr key={l.id}>
                  <td data-l="Person"><Who name={l.employee.name} sub={l.employee.country} href={`/people/${l.employeeId}`} /></td>
                  <td data-l="Type">{label(l.kind)}{l.note ? <small className="muted" style={{ display: 'block' }}>{l.note}</small> : null}</td>
                  <td data-l="Dates">{fmtDate(l.startDate)} – {fmtDate(l.endDate)}</td>
                  <td data-l="Days">{l.days}</td>
                  <td data-l="Status"><Tag v={l.status} />{l.decidedBy ? <small className="muted" style={{ display: 'block' }}>by {l.decidedBy}</small> : null}</td>
                  <td data-l="">
                    {l.status === 'PENDING' && canDecide(l.employee.managerId) ? (
                      <form action={decideLeave} style={{ display: 'flex', gap: 6 }}>
                        <input type="hidden" name="id" value={l.id} />
                        <button className="btn s" name="status" value="REJECTED">Decline</button>
                        <button className="btn s p" name="status" value="APPROVED">Approve</button>
                      </form>
                    ) : null}
                  </td>
                </tr>
              )) : <tr><td colSpan={6} className="muted">No time off yet.</td></tr>}
            </tbody>
          </table>
        </div>
        <section className="card">
          <div className="t"><h2>Request time off</h2></div>
          {isMgr || me.employeeId
            ? <RequestForm people={people} defaultId={me.employeeId} />
            : <p className="muted">Your login isn’t linked to a person in the directory yet.</p>}
          <p className="muted" style={{ fontSize: 13, marginBottom: 0 }}>Days are counted Monday to Friday. Public holidays aren’t deducted yet.</p>
        </section>
      </div>
    </>
  )
}
