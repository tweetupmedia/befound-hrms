import Link from 'next/link'
import { notFound } from 'next/navigation'
import { Icon } from '@/components/icon'
import { Tag } from '@/components/tag'
import { Who } from '@/components/avatar'
import { can, requireUser } from '@/lib/auth'
import { db } from '@/lib/db'
import { fmtDate } from '@/lib/dates'
import { initials, label, money } from '@/lib/format'

export default async function Person({ params }: { params: Promise<{ id: string }> }) {
  const me = await requireUser()
  const { id } = await params
  const p = await db.employee.findUnique({
    where: { id },
    include: {
      manager: true, reports: { orderBy: { name: 'asc' } },
      leave: { orderBy: { startDate: 'desc' }, take: 10 },
      documents: { select: { id: true, name: true, kind: true, createdAt: true }, orderBy: { createdAt: 'desc' } },
    },
  })
  if (!p) notFound()
  const self = me.employeeId === p.id
  const seePrivate = can(me, 'MANAGER') || self

  return (
    <>
      <Link className="back" href="/people"><Icon name="left" size={16} />Directory</Link>
      <div className="head">
        <span className="av" style={{ width: 56, height: 56, fontSize: 18, borderRadius: 14, background: 'var(--brand-soft)', color: 'var(--brand)' }}>{initials(p.name)}</span>
        <div><h1>{p.name}</h1><p className="muted" style={{ margin: 0 }}>{p.title} · {p.department}</p></div>
        {can(me, 'MANAGER') ? <div className="r"><Link className="btn" href={`/people/${p.id}/edit`}>Edit</Link></div> : null}
      </div>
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
              {can(me, 'ADMIN') || self ? <div><dt>Monthly salary</dt><dd>{money(p.salaryAmount, p.salaryCurrency)}</dd></div> : null}
            </dl>
          </section>
          {p.reports.length ? (
            <section className="card">
              <div className="t"><h2>Direct reports</h2></div>
              {p.reports.map((r) => <div className="row" key={r.id}><Who name={r.name} sub={r.title} href={`/people/${r.id}`} /></div>)}
            </section>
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
