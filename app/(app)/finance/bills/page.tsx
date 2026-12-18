import Link from 'next/link'
import { Tag } from '@/components/tag'
import { ActionForm } from '@/components/action-form'
import { requirePermission } from '@/lib/auth'
import { db } from '@/lib/db'
import { fmtDate, todayUtc } from '@/lib/dates'
import { usd } from '@/lib/format'
import { addBill, addVendor, changeVendorBank } from '../../ops-actions'

export const metadata = { title: 'Bills and vendors' }
export const dynamic = 'force-dynamic'

const ACCOUNTS = ['Software and subscriptions', 'Office and equipment', 'Professional services', 'Recruiting', 'Travel', 'Marketing', 'Rent and utilities']

export default async function Bills() {
  await requirePermission('finance.view')
  const today = todayUtc()
  const [bills, vendors, runs] = await Promise.all([
    db.bill.findMany({ include: { vendor: true }, orderBy: [{ status: 'asc' }, { dueDate: 'asc' }], take: 200 }),
    db.vendor.findMany({ include: { _count: { select: { bills: true } } }, orderBy: { name: 'asc' } }),
    db.workflowRun.findMany({ where: { kind: { in: ['BILL_PAYMENT', 'VENDOR_BANK_CHANGE'] } }, select: { id: true, subjectId: true, status: true }, orderBy: { createdAt: 'desc' } }),
  ])
  const runOf = new Map<string, string>()
  for (const r of runs) if (!runOf.has(r.subjectId)) runOf.set(r.subjectId, r.id)
  const open = bills.filter((b) => b.status === 'RECEIVED' || b.status === 'APPROVED')
  const total = (xs: typeof bills) => xs.reduce((a, b) => a + Number(b.amountUsd), 0)
  return (
    <>
      <div className="head"><h1>Bills and vendors</h1></div>
      <p className="muted" style={{ marginTop: -10 }}>Bills are checked automatically, approved by finance, and paid only when a second person releases them. New or changed bank details hold payments until someone calls the vendor back.</p>
      <div className="stats">
        <div className="kpi"><b>{usd(total(open))}</b><span>To pay</span></div>
        <div className="kpi"><b>{open.filter((b) => b.dueDate < today).length}</b><span>Overdue</span></div>
        <div className="kpi"><b>{vendors.filter((v) => !v.bankVerified).length}</b><span>Vendors on hold</span></div>
        <div className="kpi"><b>{usd(total(bills.filter((b) => b.status === 'PAID')))}</b><span>Paid</span></div>
      </div>
      <section className="card scroll" style={{ marginBottom: 20 }}>
        <div className="t"><h2>Bills</h2></div>
        <table className="stack">
          <thead><tr><th>Vendor</th><th>Bill</th><th>Due</th><th>Amount</th><th>Status</th></tr></thead>
          <tbody>
            {bills.map((b) => (
              <tr key={b.id}>
                <td data-l="Vendor"><b>{b.vendor.name}</b></td>
                <td data-l="Bill">{b.number}<small className="muted" style={{ display: 'block' }}>{b.description}</small></td>
                <td data-l="Due">{fmtDate(b.dueDate)}</td>
                <td data-l="Amount">{usd(b.amountUsd)}</td>
                <td data-l="Status">
                  {runOf.get(b.id) ? <Link href={`/workflows/${runOf.get(b.id)}`}><Tag v={b.status !== 'PAID' && b.status !== 'REJECTED' && b.dueDate < today ? 'OVERDUE' : b.status} /></Link> : <Tag v={b.status} />}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {bills.length ? null : <p className="muted">No bills yet.</p>}
      </section>
      <div className="grid">
        <section className="card">
          <div className="t"><h2>Vendors</h2></div>
          {vendors.map((v) => (
            <div className="row" key={v.id} style={{ flexWrap: 'wrap' }}>
              <div className="grow">
                <p>{v.name}</p>
                <small>{v.account} · {v._count.bills} bill{v._count.bills === 1 ? '' : 's'} · account {v.bankLast4 ? `…${v.bankLast4}` : 'not set'}{v.payoutRecipientId ? ` · Wise ${v.payoutRecipientId}` : ''}{v.pendingBankLast4 ? `, new …${v.pendingBankLast4} being verified` : ''}</small>
              </div>
              {runOf.get(v.id) && !v.bankVerified ? <Link href={`/workflows/${runOf.get(v.id)}`}><Tag v="UNVERIFIED" /></Link> : <Tag v={v.bankVerified ? 'VERIFIED' : 'UNVERIFIED'} />}
              {v.pendingBankLast4 ? null : (
                <details className="mini">
                  <summary>Change bank details</summary>
                  <ActionForm action={changeVendorBank} submit="Send for verification" small inline>
                    <input type="hidden" name="vendorId" value={v.id} />
                    <input name="bankLast4" placeholder="Last 4 digits" inputMode="numeric" maxLength={4} required aria-label="Last 4 digits of the new account" />
                    <input name="recipientId" placeholder="Wise recipient id" maxLength={40} aria-label="Wise recipient id" />
                  </ActionForm>
                </details>
              )}
            </div>
          ))}
        </section>
        <div className="col">
          <section className="card">
            <div className="t"><h2>Add a bill</h2></div>
            <ActionForm action={addBill} submit="Add bill">
              <div className="f"><label htmlFor="vendorId">Vendor</label>
                <select id="vendorId" name="vendorId" required defaultValue=""><option value="" disabled>Choose a vendor</option>{vendors.map((v) => <option key={v.id} value={v.id}>{v.name}</option>)}</select></div>
              <div className="two">
                <div className="f"><label htmlFor="number">Bill number</label><input id="number" name="number" required maxLength={60} /></div>
                <div className="f"><label htmlFor="dueDate">Due</label><input id="dueDate" name="dueDate" type="date" required /></div>
              </div>
              <div className="two">
                <div className="f"><label htmlFor="description">Description</label><input id="description" name="description" required maxLength={200} /></div>
                <div className="f"><label htmlFor="amountUsd">Amount (USD)</label><input id="amountUsd" name="amountUsd" inputMode="decimal" required /></div>
              </div>
            </ActionForm>
          </section>
          <section className="card">
            <div className="t"><h2>Add a vendor</h2></div>
            <ActionForm action={addVendor} submit="Add vendor">
              <div className="two">
                <div className="f"><label htmlFor="vname">Name</label><input id="vname" name="name" required maxLength={120} /></div>
                <div className="f"><label htmlFor="vemail">Billing email</label><input id="vemail" name="email" type="email" /></div>
              </div>
              <div className="two">
                <div className="f"><label htmlFor="account">Book bills to</label><select id="account" name="account">{ACCOUNTS.map((a) => <option key={a}>{a}</option>)}</select></div>
                <div className="f"><label htmlFor="bankLast4">Bank account, last 4 digits</label><input id="bankLast4" name="bankLast4" inputMode="numeric" maxLength={4} required /></div>
              </div>
              <div className="f"><label htmlFor="recipientId">Wise recipient id (to pay through Wise)</label><input id="recipientId" name="recipientId" maxLength={40} /></div>
            </ActionForm>
          </section>
        </div>
      </div>
    </>
  )
}
