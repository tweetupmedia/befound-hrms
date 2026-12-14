import Link from 'next/link'
import { Icon } from '@/components/icon'
import { can, requireRole } from '@/lib/auth'
import { db } from '@/lib/db'
import { PersonForm } from '../person-form'

export const metadata = { title: 'Add a person' }

export default async function NewPerson() {
  const me = await requireRole('MANAGER')
  const managers = await db.employee.findMany({ where: { status: { not: 'OFFBOARDED' } }, select: { id: true, name: true }, orderBy: { name: 'asc' } })
  return (
    <>
      <Link className="back" href="/people"><Icon name="left" size={16} />Directory</Link>
      <div className="head"><h1>Add a person</h1></div>
      <div className="card formcard"><PersonForm managers={managers} showPay={can(me, 'ADMIN')} /></div>
    </>
  )
}
