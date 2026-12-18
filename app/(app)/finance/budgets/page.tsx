import { Tag } from '@/components/tag'
import { ensureRates } from '@/lib/fx'
import { ActionForm } from '@/components/action-form'
import { requirePermission } from '@/lib/auth'
import { db } from '@/lib/db'
import { usd } from '@/lib/format'
import { toUsd } from '@/lib/money'
import { has } from '@/lib/permissions'
import { setBudget } from '../../ops-actions'

export const metadata = { title: 'Budgets' }
export const dynamic = 'force-dynamic'

export default async function Budgets() {
  const me = await requirePermission('finance.view')
  await ensureRates()
  const year = new Date().getUTCFullYear()
  const [people, budgets, seats] = await Promise.all([
    db.employee.findMany({ where: { status: { not: 'OFFBOARDED' } }, select: { department: true, status: true, salaryAmount: true, salaryCurrency: true } }),
    db.budget.findMany({ where: { year } }),
    db.appAccess.findMany({ where: { status: 'ACTIVE' }, select: { app: { select: { seatCostUsd: true } }, employee: { select: { department: true } } } }),
  ])
  const depts = [...new Set([...people.map((p) => p.department), ...budgets.map((b) => b.department)])].sort()
  const rows = depts.map((d) => {
    const ps = people.filter((p) => p.department === d)
    const pay = ps.reduce((a, p) => a + (p.salaryAmount ? toUsd(Number(p.salaryAmount), p.salaryCurrency) ?? 0 : 0), 0) * 12
    const apps = seats.filter((s) => s.employee.department === d).reduce((a, s) => a + Number(s.app.seatCostUsd), 0) * 12
    const budget = budgets.find((b) => b.department === d)
    const cost = pay + apps
    return { d, heads: ps.length, pay, apps, cost, budget: budget ? Number(budget.amountUsd) : null }
  })
  const tot = rows.reduce((a, r) => ({ cost: a.cost + r.cost, budget: a.budget + (r.budget ?? 0) }), { cost: 0, budget: 0 })
  return (
    <>
      <div className="head"><h1>People budgets {year}</h1></div>
      <p className="muted" style={{ marginTop: -10 }}>Run-rate cost per department from the people records (salaries) and IT (app seats), against the budget finance sets. It updates the moment someone is hired, changes team or leaves.</p>
      <div className="stats">
        <div className="kpi"><b>{usd(Math.round(tot.cost))}</b><span>Annual run rate</span></div>
        <div className="kpi"><b>{usd(tot.budget)}</b><span>Budget</span></div>
        <div className="kpi"><b>{usd(Math.round(tot.budget - tot.cost))}</b><span>Headroom</span></div>
        <div className="kpi"><b>{people.length}</b><span>People</span></div>
      </div>
      <div className="grid">
        <section className="card scroll">
          <table className="stack">
            <thead><tr><th>Department</th><th>People</th><th>Salaries</th><th>App seats</th><th>Budget</th><th></th></tr></thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.d}>
                  <td data-l="Department"><b>{r.d}</b></td>
                  <td data-l="People">{r.heads}</td>
                  <td data-l="Salaries">{usd(Math.round(r.pay))}</td>
                  <td data-l="App seats">{usd(Math.round(r.apps))}</td>
                  <td data-l="Budget">{r.budget == null ? '—' : usd(r.budget)}</td>
                  <td data-l="">{r.budget == null ? null : <Tag v={r.cost > r.budget ? 'OVER' : 'UNDER'} />}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="muted" style={{ fontSize: 13 }}>Salaries are converted at planning rates, not live FX.</p>
        </section>
        {has(me, 'finance.approve') ? (
          <section className="card">
            <div className="t"><h2>Set a budget</h2></div>
            <ActionForm action={setBudget} submit="Save budget">
              <input type="hidden" name="year" value={year} />
              <div className="two">
                <div className="f"><label htmlFor="department">Department</label><input id="department" name="department" list="depts" required /></div>
                <div className="f"><label htmlFor="amountUsd">Annual budget (USD)</label><input id="amountUsd" name="amountUsd" inputMode="decimal" required /></div>
              </div>
              <datalist id="depts">{depts.map((d) => <option key={d} value={d} />)}</datalist>
            </ActionForm>
          </section>
        ) : null}
      </div>
    </>
  )
}
