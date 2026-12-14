import Link from 'next/link'
import { notFound } from 'next/navigation'
import { Icon } from '@/components/icon'
import { can, requireRole } from '@/lib/auth'
import { db } from '@/lib/db'
import { toDateOnly } from '@/lib/dates'
import { PersonForm } from '../../person-form'

export const metadata = { title: 'Edit person' }

export default async function EditPerson({ params }: { params: Promise<{ id: string }> }) {
  const me = await requireRole('MANAGER')
  const { id } = await params
  const [p, managers] = await Promise.all([
    db.employee.findUnique({ where: { id } }),
    db.employee.findMany({ where: { status: { not: 'OFFBOARDED' } }, select: { id: true, name: true }, orderBy: { name: 'asc' } }),
  ])
  if (!p) notFound()
  const person = {
    ...p, startDate: toDateOnly(p.startDate),
    salaryAmount: p.salaryAmount?.toString() ?? null,
  }
  return (
    <>
      <Link className="back" href={`/people/${id}`}><Icon name="left" size={16} />{p.name}</Link>
      <div className="head"><h1>Edit {p.name}</h1></div>
      <div className="card formcard"><PersonForm person={person} managers={managers} showPay={can(me, 'ADMIN')} /></div>
    </>
  )
}
