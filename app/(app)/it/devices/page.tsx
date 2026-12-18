import Link from 'next/link'
import { Tag } from '@/components/tag'
import { ActionForm } from '@/components/action-form'
import { requirePermission } from '@/lib/auth'
import { db } from '@/lib/db'
import { label, usd } from '@/lib/format'
import { addAsset, updateAsset } from '../../ops-actions'

export const metadata = { title: 'Devices' }
export const dynamic = 'force-dynamic'

export default async function Devices() {
  await requirePermission('it.manage')
  const [assets, people] = await Promise.all([
    db.asset.findMany({ include: { employee: { select: { id: true, name: true, country: true } } }, orderBy: [{ status: 'asc' }, { tag: 'asc' }] }),
    db.employee.findMany({ where: { status: { not: 'OFFBOARDED' } }, select: { id: true, name: true }, orderBy: { name: 'asc' } }),
  ])
  const n = (s: string) => assets.filter((a) => a.status === s).length
  return (
    <>
      <div className="head"><h1>Devices</h1></div>
      <p className="muted" style={{ marginTop: -10 }}>Onboarding reserves a laptop from stock automatically; offboarding asks for it back. You confirm the physical steps.</p>
      <div className="stats">
        <div className="kpi"><b>{n('IN_STOCK')}</b><span>In stock</span></div>
        <div className="kpi"><b>{n('SHIPPING')}</b><span>Shipping</span></div>
        <div className="kpi"><b>{n('ASSIGNED')}</b><span>Assigned</span></div>
        <div className="kpi"><b>{n('RETURN_PENDING')}</b><span>Return due</span></div>
      </div>
      <div className="grid">
        <section className="card scroll">
          <table className="stack">
            <thead><tr><th>Device</th><th>Type</th><th>With</th><th>Status</th><th></th></tr></thead>
            <tbody>
              {assets.map((a) => (
                <tr key={a.id}>
                  <td data-l="Device"><b>{a.tag}</b><small className="muted" style={{ display: 'block' }}>{a.model}{a.costUsd ? ` · ${usd(a.costUsd)}` : ''}</small></td>
                  <td data-l="Type">{label(a.kind)}</td>
                  <td data-l="With">{a.employee ? <Link href={`/people/${a.employee.id}`}>{a.employee.name}</Link> : '—'}</td>
                  <td data-l="Status"><Tag v={a.status} /></td>
                  <td data-l="">
                    {a.status === 'IN_STOCK' ? (
                      <ActionForm action={updateAsset} submit="Assign" small inline>
                        <input type="hidden" name="id" value={a.id} /><input type="hidden" name="op" value="assign" />
                        <select name="employeeId" required defaultValue="" aria-label="Assign to"><option value="" disabled>Assign to…</option>{people.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select>
                      </ActionForm>
                    ) : a.status === 'RETIRED' ? null : (
                      <ActionForm action={updateAsset} submit="Back in stock" small inline>
                        <input type="hidden" name="id" value={a.id} /><input type="hidden" name="op" value="return" />
                      </ActionForm>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {assets.length ? null : <p className="muted">No devices yet.</p>}
        </section>
        <section className="card">
          <div className="t"><h2>Add a device to stock</h2></div>
          <ActionForm action={addAsset} submit="Add device">
            <div className="two">
              <div className="f"><label htmlFor="tag">Asset tag</label><input id="tag" name="tag" required maxLength={40} placeholder="BF-LT-010" /></div>
              <div className="f"><label htmlFor="kind">Type</label><select id="kind" name="kind"><option value="LAPTOP">Laptop</option><option value="MONITOR">Monitor</option><option value="PHONE">Phone</option><option value="OTHER">Other</option></select></div>
            </div>
            <div className="f"><label htmlFor="model">Model</label><input id="model" name="model" required maxLength={120} /></div>
            <div className="two">
              <div className="f"><label htmlFor="serial">Serial number</label><input id="serial" name="serial" maxLength={80} /></div>
              <div className="f"><label htmlFor="costUsd">Cost (USD)</label><input id="costUsd" name="costUsd" inputMode="decimal" /></div>
            </div>
          </ActionForm>
        </section>
      </div>
    </>
  )
}
