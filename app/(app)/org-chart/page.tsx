import type { Employee } from '@prisma/client'
import Link from 'next/link'
import { requireUser } from '@/lib/auth'
import { db } from '@/lib/db'
import { initials } from '@/lib/format'

export const metadata = { title: 'Org chart' }

function Node({ p }: { p: Employee }) {
  return (
    <Link className="node" href={`/people/${p.id}`} style={{ color: 'inherit', textDecoration: 'none' }}>
      <span className="av">{initials(p.name)}</span><div><b>{p.name}</b><small>{p.title}</small></div>
    </Link>
  )
}

export default async function OrgChart() {
  await requireUser()
  const people = await db.employee.findMany({ where: { status: { not: 'OFFBOARDED' } }, orderBy: { name: 'asc' } })
  const top = people.filter((p) => !p.managerId)
  const kids = (id: string) => people.filter((p) => p.managerId === id)
  const Branch = ({ p }: { p: Employee }): React.ReactElement => (
    <div className="branch">
      <Node p={p} />
      {kids(p.id).length ? <div className="kids">{kids(p.id).map((k) => <Branch key={k.id} p={k} />)}</div> : null}
    </div>
  )
  return (
    <>
      <div className="head"><h1>Org chart</h1></div>
      <div className="card scroll">
        <div className="org"><div className="lvl" style={{ paddingTop: 0 }}>{top.map((p) => <Branch key={p.id} p={p} />)}</div></div>
      </div>
    </>
  )
}
