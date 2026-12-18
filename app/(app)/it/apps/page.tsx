import Link from 'next/link'
import { Tag } from '@/components/tag'
import { ActionForm } from '@/components/action-form'
import { requireUser } from '@/lib/auth'
import { db } from '@/lib/db'
import { usd } from '@/lib/format'
import { has } from '@/lib/permissions'
import { addApp, requestAccess, revokeAccess, setAppProvider } from '../../ops-actions'
import { PROVIDERS } from '@/lib/integrations'

export const metadata = { title: 'Apps and access' }
export const dynamic = 'force-dynamic'

export default async function Apps() {
  const me = await requireUser()
  const manage = has(me, 'it.manage')
  const [apps, mine, people] = await Promise.all([
    db.softwareApp.findMany({
      include: { access: { where: { status: { in: ['ACTIVE', 'REQUESTED'] } }, include: { employee: { select: { id: true, name: true } } } } },
      orderBy: { name: 'asc' },
    }),
    me.employeeId ? db.appAccess.findMany({ where: { employeeId: me.employeeId }, include: { app: true } }) : [],
    manage ? db.employee.findMany({ where: { status: { not: 'OFFBOARDED' } }, select: { id: true, name: true }, orderBy: { name: 'asc' } }) : [],
  ])
  const seats = apps.reduce((a, x) => a + x.access.filter((s) => s.status === 'ACTIVE').length, 0)
  const monthly = apps.reduce((a, x) => a + Number(x.seatCostUsd) * x.access.filter((s) => s.status === 'ACTIVE').length, 0)
  const statusOf = (appId: string) => mine.find((m) => m.appId === appId)?.status
  const requestable = apps.filter((a) => statusOf(a.id) !== 'ACTIVE' && statusOf(a.id) !== 'REQUESTED')
  return (
    <>
      <div className="head"><h1>Apps and access</h1></div>
      <p className="muted" style={{ marginTop: -10 }}>Accounts follow the people record: new hires get their department’s standard apps, team moves add the new team’s, and leavers lose everything on their last day. Anything else is a request with an approval.</p>
      <div className="stats">
        <div className="kpi"><b>{apps.length}</b><span>Apps</span></div>
        <div className="kpi"><b>{seats}</b><span>Active seats</span></div>
        <div className="kpi"><b>{usd(Math.round(monthly))}</b><span>Seat cost a month</span></div>
        <div className="kpi"><b>{apps.reduce((a, x) => a + x.access.filter((s) => s.status === 'REQUESTED').length, 0)}</b><span>Requests waiting</span></div>
      </div>
      <div className="grid">
        <section className="card scroll">
          <div className="t"><h2>Catalogue</h2></div>
          <table className="stack">
            <thead><tr><th>App</th><th>Standard for</th><th>Seats</th><th>{manage ? 'Who has it' : 'You'}</th></tr></thead>
            <tbody>
              {apps.map((a) => (
                <tr key={a.id}>
                  <td data-l="App"><b>{a.name}</b><small className="muted" style={{ display: 'block' }}>{a.category}{Number(a.seatCostUsd) ? ` · ${usd(a.seatCostUsd)}/seat` : ''}{a.sensitive ? ' · sensitive' : ''}</small>
                    {a.provider ? <small className="muted" style={{ display: 'block' }}>Accounts via {PROVIDERS[a.provider]?.info.name}{PROVIDERS[a.provider]?.ready() ? '' : ' (not connected yet)'}</small> : null}
                    {manage ? (
                      <details className="mini"><summary>Account system</summary>
                        <ActionForm action={setAppProvider} submit="Save" small inline resetOnOk={false}>
                          <input type="hidden" name="appId" value={a.id} />
                          <select name="provider" defaultValue={a.provider ?? ''} aria-label={`Account system for ${a.name}`}>
                            <option value="">By hand</option>
                            {Object.entries(PROVIDERS).map(([k, p]) => <option key={k} value={k}>{p.info.name}</option>)}
                          </select>
                        </ActionForm>
                      </details>
                    ) : null}
                  </td>
                  <td data-l="Standard for">{a.defaultFor.includes('*') ? 'Everyone' : a.defaultFor.join(', ') || 'On request'}</td>
                  <td data-l="Seats">{a.access.filter((s) => s.status === 'ACTIVE').length}</td>
                  <td data-l={manage ? 'Who' : 'You'}>
                    {manage ? (
                      <details className="mini">
                        <summary>{a.access.length} {a.access.length === 1 ? 'person' : 'people'}</summary>
                        {a.access.map((s) => (
                          <div className="row" key={s.id}>
                            <div className="grow"><Link href={`/people/${s.employee.id}`}>{s.employee.name}</Link></div>
                            {s.status === 'ACTIVE' ? <ActionForm action={revokeAccess} submit="Revoke" small inline><input type="hidden" name="id" value={s.id} /></ActionForm> : <Tag v={s.status} />}
                          </div>
                        ))}
                      </details>
                    ) : statusOf(a.id) ? <Tag v={statusOf(a.id)!} /> : '—'}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
        <div className="col">
          <section className="card">
            <div className="t"><h2>Request access</h2></div>
            <ActionForm action={requestAccess} submit="Send request" pendingText="Sending…">
              {manage ? (
                <div className="f"><label htmlFor="employeeId">For</label>
                  <select id="employeeId" name="employeeId" defaultValue={me.employeeId ?? ''} required><option value="" disabled>Choose someone</option>{people.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></div>
              ) : null}
              <div className="f"><label htmlFor="appId">App</label>
                <select id="appId" name="appId" required defaultValue=""><option value="" disabled>Choose an app</option>{(manage ? apps : requestable).map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}</select></div>
              <div className="f"><label htmlFor="reason">Why do you need it?</label><input id="reason" name="reason" maxLength={300} /></div>
            </ActionForm>
          </section>
          {manage ? (
            <section className="card">
              <div className="t"><h2>Add an app</h2></div>
              <ActionForm action={addApp} submit="Add app">
                <div className="two">
                  <div className="f"><label htmlFor="name">Name</label><input id="name" name="name" required maxLength={80} /></div>
                  <div className="f"><label htmlFor="category">Category</label><input id="category" name="category" required maxLength={60} placeholder="Design" /></div>
                </div>
                <div className="two">
                  <div className="f"><label htmlFor="defaultFor">Standard for (departments, comma separated, * for all)</label><input id="defaultFor" name="defaultFor" maxLength={200} /></div>
                  <div className="f"><label htmlFor="seatCostUsd">Seat cost a month (USD)</label><input id="seatCostUsd" name="seatCostUsd" inputMode="decimal" /></div>
                </div>
                <label className="chk"><input type="checkbox" name="sensitive" /> Sensitive: every account needs an approval</label>
              </ActionForm>
            </section>
          ) : null}
        </div>
      </div>
    </>
  )
}
