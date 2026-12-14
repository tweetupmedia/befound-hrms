import { Tag } from '@/components/tag'
import { requireRole } from '@/lib/auth'
import { db } from '@/lib/db'
import { fmtDate, todayUtc } from '@/lib/dates'
import { usd } from '@/lib/format'
import { markInvoicePaid } from '../actions'

export const metadata = { title: 'Invoices' }

export default async function Invoices() {
  await requireRole('ADMIN')
  const today = todayUtc()
  const rows = await db.invoice.findMany({ orderBy: [{ status: 'asc' }, { dueDate: 'asc' }] })
  const due = rows.filter((i) => i.status === 'DUE')
  const sum = (xs: typeof rows) => xs.reduce((a, i) => a + Number(i.amountUsd), 0)
  return (
    <>
      <div className="head"><h1>Invoices</h1></div>
      <div className="stats">
        <div className="kpi"><b>{usd(sum(due))}</b><span>Outstanding</span></div>
        <div className="kpi"><b>{due.filter((i) => i.dueDate < today).length}</b><span>Overdue</span></div>
        <div className="kpi"><b>{usd(sum(rows.filter((i) => i.status === 'PAID')))}</b><span>Paid</span></div>
        <div className="kpi"><b>{rows.length}</b><span>Invoices</span></div>
      </div>
      <div className="card scroll">
        <table className="stack">
          <thead><tr><th>Invoice</th><th>Description</th><th>Due</th><th>Amount</th><th>Status</th><th></th></tr></thead>
          <tbody>
            {rows.map((i) => (
              <tr key={i.id}>
                <td data-l="Invoice"><b>{i.number}</b></td>
                <td data-l="Description">{i.description}</td>
                <td data-l="Due">{fmtDate(i.dueDate)}</td>
                <td data-l="Amount">{usd(i.amountUsd)}</td>
                <td data-l="Status"><Tag v={i.status === 'DUE' && i.dueDate < today ? 'OVERDUE' : i.status} /></td>
                <td data-l="">{i.status === 'DUE' ? <form action={markInvoicePaid}><input type="hidden" name="id" value={i.id} /><button className="btn s p">Mark paid</button></form> : null}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  )
}
