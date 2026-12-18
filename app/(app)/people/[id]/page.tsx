import Link from 'next/link'
import { notFound } from 'next/navigation'
import { Icon } from '@/components/icon'
import { Tag } from '@/components/tag'
import { Who } from '@/components/avatar'
import { can, requireUser } from '@/lib/auth'
import { db } from '@/lib/db'
import { fmtDate } from '@/lib/dates'
import { initials, label, money } from '@/lib/format'
import { has } from '@/lib/permissions'
import { ActionForm } from '@/components/action-form'
import { startOffboarding } from '../../ops-actions'

export default async function Person({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ pay?: string }> }) {
  const me = await requireUser()
  const { id } = await params
  const { pay } = await searchParams
  const p = await db.employee.findUnique({
    where: { id },
    include: {
      manager: true, reports: { orderBy: { name: 'asc' } },
      leave: { orderBy: { startDate: 'desc' }, take: 10 },
      documents: { select: { id: true, name: true, kind: true, createdAt: true }, orderBy: { createdAt: 'desc' } },
      workflows: { include: { steps: { select: { status: true } } }, orderBy: { createdAt: 'desc' }, take: 10 },
      assets: { where: { status: { not: 'RETIRED' } }, orderBy: { tag: 'asc' } },
      appAccess: { where: { status: { not: 'REVOKED' } }, include: { app: { select: { name: true } } }, orderBy: { app: { name: 'asc' } } },
    },
  })
  if (!p) notFound()
  const self = me.employeeId === p.id
  const seePrivate = can(me, 'MANAGER') || self
  const seeIt = seePrivate || has(me, 'it.manage')
  const leaving = p.workflows.find((w) => w.kind === 'OFFBOARDING' && w.status === 'RUNNING')
  const canOffboard = has(me, 'people.offboard') && p.status !== 'OFFBOARDED' && !leaving && !self
  const managers = canOffboard && p.reports.length ? await db.employee.findMany({ where: { status: { not: 'OFFBOARDED' }, NOT: { id: p.id } }, select: { id: true, name: true }, orderBy: { name: 'asc' } }) : []

  return (
    <>
      <Link className="back" href="/people"><Icon name="left" size={16} />Directory</Link>
      <div className="head">
        <span className="av" style={{ width: 56, height: 56, fontSize: 18, borderRadius: 14, background: 'var(--brand-soft)', color: 'var(--brand)' }}>{initials(p.name)}</span>
        <div><h1>{p.name}</h1><p className="muted" style={{ margin: 0 }}>{p.title} · {p.department}</p></div>
        {can(me, 'MANAGER') ? <div className="r"><Link className="btn" href={`/people/${p.id}/edit`}>Edit</Link></div> : null}
      </div>
      {pay === 'pending' ? <p className="okmsg banner-ok">Saved. The pay change is waiting for a finance approver and applies to payroll once approved.</p> : null}
      <div className="grid">
        <div className="col">
          <section className="card">
            <div className="t"><h2>Details</h2><span className="r"><Tag v={p.status} /></span></div>
            <dl className="kv">
              <div><dt>Work email</dt><dd>{p.email}</dd></div>
              <div><dt>Country of work</dt><dd>{p.country}</dd></div>
              <div><dt>Hire type</dt><dd>{label(p.hireType)}</dd></div>
              <div><dt>Start date</dt><dd>{fmtDate(p.startDate)}</dd></div>
              <div><dt>Manager</dt><dd>{p.manager ? <Link href={`/people/${p.manager.id}`}>{p.manager.name}</Link> : '—'}</dd></div>
              {has(me, 'pay.manage') || self ? <div><dt>Monthly salary</dt><dd>{money(p.salaryAmount, p.salaryCurrency)}</dd></div> : null}
            </dl>
          </section>
          {p.reports.length ? (
            <section className="card">
              <div className="t"><h2>Direct reports</h2></div>
              {p.reports.map((r) => <div className="row" key={r.id}><Who name={r.name} sub={r.title} href={`/people/${r.id}`} /></div>)}
            </section>
          ) : null}
          {seePrivate && p.workflows.length ? (
            <section className="card">
              <div className="t"><h2>Workflows</h2><span className="r"><Link href="/workflows" className="muted">All</Link></span></div>
              {p.workflows.map((w) => {
                const done = w.steps.filter((s) => s.status === 'DONE' || s.status === 'SKIPPED').length
                return (
                  <div className="row" key={w.id}>
                    <div className="grow"><p><Link href={`/workflows/${w.id}`}>{w.title}</Link></p><small>{done} of {w.steps.length} steps · {fmtDate(w.createdAt)}</small></div>
                    <Tag v={w.status} />
                  </div>
                )
              })}
            </section>
          ) : null}
          {seeIt ? (
            <section className="card">
              <div className="t"><h2>Apps and devices</h2></div>
              {p.assets.map((a) => (
                <div className="row" key={a.id}><Icon name="it" /><div className="grow"><p>{a.model}</p><small>{a.tag}</small></div><Tag v={a.status} /></div>
              ))}
              {p.appAccess.length ? (
                <div className="row"><div className="grow"><p>Apps</p><small>{p.appAccess.map((a) => a.app.name + (a.status === 'REQUESTED' ? ' (requested)' : '')).join(', ')}</small></div></div>
              ) : null}
              {!p.assets.length && !p.appAccess.length ? <p className="muted" style={{ margin: 0 }}>No devices or app accounts.</p> : null}
            </section>
          ) : null}
          {canOffboard ? (
            <section className="card">
              <div className="t"><h2>Offboarding</h2></div>
              <details className="mini">
                <summary>Start offboarding {p.name.split(' ')[0]}</summary>
                <p className="muted" style={{ fontSize: 13 }}>This starts one workflow: finance approves final pay, IT revokes access on the last day and asks for equipment back, and HR holds the exit conversation.</p>
                <ActionForm action={startOffboarding} submit="Start offboarding">
                  <input type="hidden" name="employeeId" value={p.id} />
                  <div className="two">
                    <div className="f"><label htmlFor="lastDay">Last day</label><input id="lastDay" name="lastDay" type="date" required /></div>
                    <div className="f"><label htmlFor="reason">Reason (private)</label><input id="reason" name="reason" maxLength={300} /></div>
                  </div>
                  {p.reports.length ? (
                    <div className="f"><label htmlFor="newManagerId">Move their {p.reports.length} direct report{p.reports.length === 1 ? '' : 's'} to</label>
                      <select id="newManagerId" name="newManagerId" required defaultValue=""><option value="" disabled>Choose a manager</option>{managers.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}</select></div>
                  ) : null}
                </ActionForm>
              </details>
            </section>
          ) : leaving ? (
            <section className="card"><div className="t"><h2>Leaving</h2></div><p style={{ margin: 0 }}><Link href={`/workflows/${leaving.id}`}>{leaving.title}</Link></p></section>
          ) : null}
        </div>
        <div className="col">
          {seePrivate ? (
            <>
              <section className="card">
                <div className="t"><h2>Time off</h2></div>
                {p.leave.length ? p.leave.map((l) => (
                  <div className="row" key={l.id}>
                    <div className="grow"><p>{label(l.kind)}</p><small>{fmtDate(l.startDate)} – {fmtDate(l.endDate)} · {l.days} days</small></div>
                    <Tag v={l.status} />
                  </div>
                )) : <p className="muted" style={{ margin: 0 }}>No time off yet.</p>}
              </section>
              <section className="card">
                <div className="t"><h2>Documents</h2></div>
                {p.documents.length ? p.documents.map((d) => (
                  <div className="row" key={d.id}>
                    <Icon name="doc" />
                    <div className="grow"><p>{d.name}</p><small>{label(d.kind)} · {fmtDate(d.createdAt)}</small></div>
                    <a className="btn s" href={`/api/documents/${d.id}`}><Icon name="down" size={14} />Download</a>
                  </div>
                )) : <p className="muted" style={{ margin: 0 }}>No documents yet.</p>}
              </section>
            </>
          ) : null}
        </div>
      </div>
    </>
  )
}
