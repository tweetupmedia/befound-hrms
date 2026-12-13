import Link from 'next/link'
import type { Prisma } from '@prisma/client'
import { Icon } from '@/components/icon'
import { Tag } from '@/components/tag'
import { Who } from '@/components/avatar'
import { can, requireUser } from '@/lib/auth'
import { db } from '@/lib/db'
import { fmtDate } from '@/lib/dates'
import { label } from '@/lib/format'

export const metadata = { title: 'Directory' }
const TYPES = ['EOR', 'EMPLOYEE', 'CONTRACTOR'] as const
const STATUSES = ['ACTIVE', 'ONBOARDING', 'INVITED', 'OFFBOARDED'] as const

export default async function People({ searchParams }: { searchParams: Promise<{ q?: string; type?: string; status?: string }> }) {
  const me = await requireUser()
  const sp = await searchParams
  const q = sp.q?.trim() ?? ''
  const type = TYPES.find((t) => t === sp.type)
  const status = STATUSES.find((s) => s === sp.status)
  const where: Prisma.EmployeeWhereInput = {
    ...(type ? { hireType: type } : {}),
    ...(status ? { status } : { status: { not: 'OFFBOARDED' } }),
    ...(q ? { OR: ['name', 'title', 'country', 'department'].map((f) => ({ [f]: { contains: q, mode: 'insensitive' } })) } : {}),
  }
  const [rows, all] = await Promise.all([
    db.employee.findMany({ where, orderBy: { name: 'asc' } }),
    db.employee.findMany({ where: { status: { not: 'OFFBOARDED' } }, select: { hireType: true, country: true } }),
  ])
  const c = (t: string) => all.filter((p) => p.hireType === t).length

  return (
    <>
      <div className="head"><h1>Directory</h1>
        {can(me, 'MANAGER') ? <div className="r"><Link className="btn p" href="/people/new"><Icon name="plus" />Add person</Link></div> : null}
      </div>
      <div className="stats">
        <div className="kpi"><b>{all.length}</b><span>People</span></div>
        <div className="kpi"><b>{c('EOR')}</b><span>EOR employees</span></div>
        <div className="kpi"><b>{c('CONTRACTOR')}</b><span>Contractors</span></div>
        <div className="kpi"><b>{new Set(all.map((p) => p.country)).size}</b><span>Countries</span></div>
      </div>
      <div className="card">
        <form className="filters" method="get">
          <input name="q" type="search" placeholder="Search name, role, country" defaultValue={q} aria-label="Search people" />
          <select name="type" defaultValue={type ?? ''} aria-label="Hire type"><option value="">All types</option>{TYPES.map((t) => <option key={t} value={t}>{label(t)}</option>)}</select>
          <select name="status" defaultValue={status ?? ''} aria-label="Status"><option value="">Current people</option>{STATUSES.map((s) => <option key={s} value={s}>{label(s)}</option>)}</select>
          <button className="btn">Filter</button>
        </form>
        <div className="scroll">
          <table className="stack">
            <thead><tr><th>Name</th><th>Country</th><th>Type</th><th>Department</th><th>Start date</th><th>Status</th></tr></thead>
            <tbody>
              {rows.length ? rows.map((p) => (
                <tr key={p.id}>
                  <td data-l="Name"><Who name={p.name} sub={p.title} href={`/people/${p.id}`} /></td>
                  <td data-l="Country">{p.country}</td>
                  <td data-l="Type">{label(p.hireType)}</td>
                  <td data-l="Department">{p.department}</td>
                  <td data-l="Start date">{fmtDate(p.startDate)}</td>
                  <td data-l="Status"><Tag v={p.status} /></td>
                </tr>
              )) : <tr><td colSpan={6} className="muted">No one matches those filters.</td></tr>}
            </tbody>
          </table>
        </div>
      </div>
    </>
  )
}
