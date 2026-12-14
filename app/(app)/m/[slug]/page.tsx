import Link from 'next/link'
import { notFound } from 'next/navigation'
import { DeskArt } from '@/components/art'
import { MODULE_NAMES } from '@/components/nav'
import { requireUser } from '@/lib/auth'

export default async function ModulePlaceholder({ params }: { params: Promise<{ slug: string }> }) {
  await requireUser()
  const { slug } = await params
  const name = MODULE_NAMES[`/m/${slug}`]
  if (!name) notFound()
  return (
    <>
      <div className="head"><h1>{name}</h1></div>
      <div className="card ph">
        <div>
          <h2 style={{ fontSize: 20 }}>This module is next on the build list</h2>
          <p className="muted">{name} will use the same people, payroll and finance records as the rest of Befound.</p>
          <Link className="btn p" href="/">Back to home</Link>
        </div>
        <DeskArt />
      </div>
    </>
  )
}
