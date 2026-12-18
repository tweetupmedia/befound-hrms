import Link from 'next/link'
import { Tag } from '@/components/tag'
import { ActionForm } from '@/components/action-form'
import { requireUser } from '@/lib/auth'
import { db } from '@/lib/db'
import { fmtDate, toDateOnly, todayUtc } from '@/lib/dates'
import { money, usd } from '@/lib/format'
import { EXPENSE_CATEGORIES, EXPENSE_LIMITS } from '@/lib/money'
import { has } from '@/lib/permissions'
import { submitExpense } from '../../ops-actions'

export const metadata = { title: 'Expenses' }
export const dynamic = 'force-dynamic'

export default async function Expenses() {
  const me = await requireUser()
  const seeAll = has(me, 'finance.approve')
  const isMgr = Boolean(me.employeeId)
  const where = seeAll ? {} : { OR: [{ employeeId: me.employeeId ?? '-' }, ...(isMgr ? [{ employee: { managerId: me.employeeId } }] : [])] }
  const [claims, runs] = await Promise.all([
    db.expenseClaim.findMany({ where, include: { employee: { select: { id: true, name: true } } }, orderBy: { createdAt: 'desc' }, take: 200 }),
    db.workflowRun.findMany({ where: { kind: 'EXPENSE' }, select: { id: true, subjectId: true } }),
  ])
  const runOf = new Map(runs.map((r) => [r.subjectId, r.id]))
  const sum = (s: string) => claims.filter((c) => c.status === s).reduce((a, c) => a + Number(c.amountUsd), 0)
  return (
    <>
      <div className="head"><h1>Expenses</h1></div>
      <div className="stats">
        <div className="kpi"><b>{usd(sum('SUBMITTED'))}</b><span>Waiting for approval</span></div>
        <div className="kpi"><b>{usd(sum('APPROVED'))}</b><span>Approved, paid with next payroll</span></div>
        <div className="kpi"><b>{usd(sum('REIMBURSED'))}</b><span>Reimbursed</span></div>
        <div className="kpi"><b>{claims.length}</b><span>Claims</span></div>
      </div>
      <div className="grid">
        <section className="card scroll">
          <div className="t"><h2>{seeAll ? 'All claims' : 'Your and your team’s claims'}</h2></div>
          <table className="stack">
            <thead><tr><th>Who</th><th>What</th><th>Amount</th><th>Spent</th><th>Status</th></tr></thead>
            <tbody>
              {claims.map((c) => (
                <tr key={c.id}>
                  <td data-l="Who"><Link href={`/people/${c.employee.id}`}>{c.employee.name}</Link></td>
                  <td data-l="What"><b>{c.category}</b><small className="muted" style={{ display: 'block' }}>{c.description}</small></td>
                  <td data-l="Amount">{money(c.amount, c.currency)}{c.currency !== 'USD' ? <small className="muted" style={{ display: 'block' }}>{usd(c.amountUsd)}</small> : null}{c.overPolicy ? <small className="late" style={{ display: 'block' }}>Over policy</small> : null}</td>
                  <td data-l="Spent">{fmtDate(c.spentOn)}</td>
                  <td data-l="Status">{runOf.get(c.id) ? <Link href={`/workflows/${runOf.get(c.id)}`}><Tag v={c.status} /></Link> : <Tag v={c.status} />}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {claims.length ? null : <p className="muted">No expense claims yet.</p>}
        </section>
        <section className="card">
          <div className="t"><h2>Claim an expense</h2></div>
          {me.employeeId ? (
            <ActionForm action={submitExpense} submit="Send for approval" pendingText="Sending…">
              <div className="two">
                <div className="f"><label htmlFor="category">Category</label>
                  <select id="category" name="category">{EXPENSE_CATEGORIES.map((c) => <option key={c}>{c}</option>)}</select></div>
                <div className="f"><label htmlFor="spentOn">Date</label><input id="spentOn" name="spentOn" type="date" required max={toDateOnly(todayUtc())} /></div>
              </div>
              <div className="f"><label htmlFor="description">What was it for?</label><input id="description" name="description" required maxLength={300} /></div>
              <div className="two">
                <div className="f"><label htmlFor="amount">Amount</label><input id="amount" name="amount" inputMode="decimal" required /></div>
                <div className="f"><label htmlFor="currency">Currency</label><input id="currency" name="currency" maxLength={3} defaultValue="USD" required /></div>
              </div>
            </ActionForm>
          ) : <p className="muted">Your login isn’t linked to an employee profile, so you can’t claim expenses.</p>}
          <p className="muted" style={{ fontSize: 13, marginBottom: 0 }}>
            Your manager approves every claim. Claims above the policy limit also go to finance: {Object.entries(EXPENSE_LIMITS).map(([k, v]) => `${k} ${usd(v)}`).join(', ')}. Approved claims are paid with the next payroll.
          </p>
        </section>
      </div>
    </>
  )
}
