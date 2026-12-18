import { Tag } from '@/components/tag'
import { ActionForm } from '@/components/action-form'
import { requirePermission } from '@/lib/auth'
import { db } from '@/lib/db'
import { fmtDate } from '@/lib/dates'
import { INTEGRATIONS } from '@/lib/integrations'
import { configured, env, missing } from '@/lib/integrations/core'
import { testIntegration } from '../../ops-actions'

export const metadata = { title: 'Integrations' }
export const dynamic = 'force-dynamic'

export default async function Integrations() {
  await requirePermission('access.manage')
  const links = await db.externalLink.findMany({ orderBy: { updatedAt: 'desc' }, take: 30 })
  return (
    <>
      <div className="head"><h1>Integrations</h1></div>
      <p className="muted" style={{ marginTop: -10 }}>
        These turn workflow steps into real actions. Keys are set as environment variables on the server (for example in Vercel › Settings › Environment Variables), never in the app.
        Until a service is connected, its steps do nothing outside Befound and say what to do by hand. Approvals stay in place either way.
      </p>
      <div className="intgrid">
        {INTEGRATIONS.map((i) => {
          const ok = configured(i)
          return (
            <section className="card" key={i.key}>
              <div className="t"><h2>{i.name}</h2><span className="r"><Tag v={ok ? 'CONNECTED' : 'NOT_CONNECTED'} /></span></div>
              <p style={{ marginTop: 0 }}>{i.does}</p>
              {ok && i.mode ? <p className="okmsg" style={{ fontWeight: 600 }}>{i.mode()}</p> : null}
              <ul className="envs">
                {i.env.map((e) => (
                  <li key={e.name}>
                    <code>{e.name}</code> {env(e.name) ? <span className="ok-t">set</span> : e.required ? <span className="late">missing</span> : <span className="muted">optional</span>}
                    <small>{e.help}</small>
                  </li>
                ))}
              </ul>
              <div className="permrow">
                <ActionForm action={testIntegration} submit="Test connection" pendingText="Testing…" small inline>
                  <input type="hidden" name="key" value={i.key} />
                </ActionForm>
                <a href={i.docs} target="_blank" rel="noreferrer">Setup guide</a>
              </div>
              {!ok ? <p className="muted" style={{ fontSize: 13, marginBottom: 0 }}>Missing: {missing(i).join(', ')}</p> : null}
            </section>
          )
        })}
      </div>
      <section className="card scroll" style={{ marginTop: 20 }}>
        <div className="t"><h2>Recent actions in connected systems</h2></div>
        <table className="stack">
          <thead><tr><th>System</th><th>What</th><th>Outside id</th><th>Status</th><th>When</th></tr></thead>
          <tbody>
            {links.map((l) => (
              <tr key={l.id}>
                <td data-l="System">{INTEGRATIONS.find((i) => i.key === l.system)?.name ?? l.system}</td>
                <td data-l="What">{l.entityType} · {l.purpose}</td>
                <td data-l="Outside id"><code>{l.externalId}</code></td>
                <td data-l="Status">{l.status ?? '—'}</td>
                <td data-l="When">{fmtDate(l.updatedAt)}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {links.length ? null : <p className="muted">Nothing yet.</p>}
      </section>
    </>
  )
}
