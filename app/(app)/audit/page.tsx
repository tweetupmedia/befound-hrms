import Link from 'next/link'
import type { Area, Prisma } from '@prisma/client'
import { requirePermission } from '@/lib/auth'
import { db } from '@/lib/db'
import { label } from '@/lib/format'

export const metadata = { title: 'Audit log' }
export const dynamic = 'force-dynamic'

const AREAS: Area[] = ['HR', 'FINANCE', 'IT']
const LINK: Record<string, (id: string) => string> = {
  WorkflowRun: (id) => `/workflows/${id}`, Employee: (id) => `/people/${id}`,
}

export default async function Audit({ searchParams }: { searchParams: Promise<{ area?: string; q?: string }> }) {
  await requirePermission('audit.view')
  const sp = await searchParams
  const area = AREAS.find((a) => a === sp.area)
  const q = sp.q?.trim()
  const where: Prisma.AuditEventWhereInput = {
    ...(area ? { area } : {}),
    ...(q ? { OR: [{ summary: { contains: q, mode: 'insensitive' } }, { actorName: { contains: q, mode: 'insensitive' } }, { action: { contains: q, mode: 'insensitive' } }] } : {}),
  }
  const rows = await db.auditEvent.findMany({ where, orderBy: { at: 'desc' }, take: 300 })
  return (
    <>
      <div className="head"><h1>Audit log</h1></div>
      <p className="muted" style={{ marginTop: -10 }}>Every change to people, money and access, and every workflow step, in one record. Entries can’t be edited.</p>
      <form className="filters">
        <input name="q" defaultValue={q} placeholder="Search who or what" aria-label="Search" />
        <select name="area" defaultValue={area ?? ''} aria-label="Area">
          <option value="">All areas</option>
          {AREAS.map((a) => <option key={a} value={a}>{label(a)}</option>)}
        </select>
        <button className="btn">Filter</button>
      </form>
      <div className="card scroll">
        <table className="stack">
          <thead><tr><th>When (UTC)</th><th>Who</th><th>Area</th><th>What happened</th></tr></thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id}>
                <td data-l="When">{r.at.toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'UTC' })}</td>
                <td data-l="Who">{r.actorName}</td>
                <td data-l="Area">{r.area ? <span className={`area a-${r.area.toLowerCase()}`}>{label(r.area)}</span> : '—'}</td>
                <td data-l="What">{LINK[r.entityType] ? <Link href={LINK[r.entityType](r.entityId)}>{r.summary}</Link> : r.summary}<small className="muted" style={{ display: 'block' }}>{r.action}</small></td>
              </tr>
            ))}
          </tbody>
        </table>
        {rows.length ? null : <p className="muted">Nothing recorded yet.</p>}
      </div>
    </>
  )
}
