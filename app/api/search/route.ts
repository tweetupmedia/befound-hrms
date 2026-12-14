import { NextResponse } from 'next/server'
import { getUser } from '@/lib/auth'
import { db } from '@/lib/db'
import { MODULE_NAMES, NAV } from '@/components/nav'
import { can } from '@/lib/auth'

export async function GET(req: Request) {
  const me = await getUser()
  if (!me) return NextResponse.json({ hits: [] }, { status: 401 })
  const q = (new URL(req.url).searchParams.get('q') ?? '').trim().slice(0, 80)
  if (!q) return NextResponse.json({ hits: [] })
  const people = await db.employee.findMany({
    where: { OR: [{ name: { contains: q, mode: 'insensitive' } }, { title: { contains: q, mode: 'insensitive' } }, { country: { contains: q, mode: 'insensitive' } }] },
    select: { id: true, name: true, title: true }, take: 12, orderBy: { name: 'asc' },
  })
  const ql = q.toLowerCase()
  const rank = (n: string) => (n.toLowerCase().startsWith(ql) ? 0 : n.toLowerCase().includes(ql) ? 1 : 2)
  people.sort((a, b) => rank(a.name) - rank(b.name))
  people.splice(6)
  const allowed = new Set(NAV.filter((g) => !g.min || can(me, g.min)).flatMap((g) => [g.href, ...(g.kids ?? []).map((k) => k.href)]))
  const pages = Object.entries(MODULE_NAMES)
    .filter(([href, l]) => allowed.has(href) && l.toLowerCase().includes(q.toLowerCase()))
    .slice(0, 5)
  return NextResponse.json({
    hits: [
      ...people.map((p) => ({ label: p.name, sub: p.title, href: `/people/${p.id}`, kind: 'person' })),
      ...pages.map(([href, l]) => ({ label: l, sub: 'Page', href, kind: 'page' })),
    ],
  })
}
