import { Tag } from '@/components/tag'
import { requirePermission } from '@/lib/auth'
import { db } from '@/lib/db'
import { fmtDate } from '@/lib/dates'
import { usd } from '@/lib/format'
import { approvePayroll, markPayrollPaid } from '../actions'
import { ActionForm } from '@/components/action-form'
import { WISE } from '@/lib/integrations/wise'
import { configured } from '@/lib/integrations/core'

export const metadata = { title: 'Payroll cycles' }

export default async function Payroll() {
  await requirePermission('finance.pay')
  const [cycles, last] = await Promise.all([
    db.payrollCycle.findMany({ orderBy: { period: 'desc' } }),
    db.auditEvent.findFirst({ where: { action: { in: ['payroll.released', 'payroll.payout_failed'] } }, orderBy: { at: 'desc' } }),
  ])
  return (
    <>
      <div className="head"><h1>Payroll cycles</h1></div>
      <p className="muted" style={{ marginTop: -10 }}>
        One person approves, another releases. {configured(WISE)
          ? 'Releasing sends contractor pay and expense reimbursements through Wise to people with a Wise recipient; EOR and employee salaries are paid by your EOR partner or payroll provider.'
          : 'Wise isn’t connected, so releasing records the payroll as paid and you pay from your bank (Admin › Integrations).'}
      </p>
      {last ? <p className={last.action === 'payroll.released' ? 'okmsg banner-ok' : 'err banner-ok'}>{last.summary} ({last.actorName}, {fmtDate(last.at)})</p> : null}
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
                  {c.status === 'APPROVED' ? <ActionForm action={markPayrollPaid} submit="Release payments" pendingText="Paying…" small inline><input type="hidden" name="id" value={c.id} /></ActionForm> : null}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  )
}
