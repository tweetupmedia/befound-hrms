import { Tag } from '@/components/tag'
import { requireRole } from '@/lib/auth'
import { db } from '@/lib/db'
import { fmtDate } from '@/lib/dates'
import { usd } from '@/lib/format'
import { approvePayroll, markPayrollPaid } from '../actions'

export const metadata = { title: 'Payroll cycles' }

export default async function Payroll() {
  await requireRole('ADMIN')
  const cycles = await db.payrollCycle.findMany({ orderBy: { period: 'desc' } })
  return (
    <>
      <div className="head"><h1>Payroll cycles</h1></div>
      <div className="card scroll">
        <table className="stack">
          <thead><tr><th>Period</th><th>Cut-off</th><th>Pay date</th><th>People</th><th>Total</th><th>Status</th><th></th></tr></thead>
          <tbody>
            {cycles.map((c) => (
              <tr key={c.id}>
                <td data-l="Period"><b>{c.period}</b></td>
                <td data-l="Cut-off">{fmtDate(c.cutoffDate)}</td>
                <td data-l="Pay date">{fmtDate(c.payDate)}</td>
                <td data-l="People">{c.headcount}</td>
                <td data-l="Total">{usd(c.totalUsd)}</td>
                <td data-l="Status"><Tag v={c.status} />{c.approvedBy ? <small className="muted" style={{ display: 'block' }}>by {c.approvedBy}</small> : null}</td>
                <td data-l="">
                  {c.status === 'OPEN' ? <form action={approvePayroll}><input type="hidden" name="id" value={c.id} /><button className="btn s p">Approve</button></form> : null}
                  {c.status === 'APPROVED' ? <form action={markPayrollPaid}><input type="hidden" name="id" value={c.id} /><button className="btn s">Mark funded</button></form> : null}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  )
}
