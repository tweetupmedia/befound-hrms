import { getUser, can } from '@/lib/auth'
import { db } from '@/lib/db'

export async function GET(_: Request, { params }: { params: Promise<{ id: string }> }) {
  const me = await getUser()
  if (!me) return new Response('Sign in first', { status: 401 })
  const { id } = await params
  const doc = await db.document.findUnique({ where: { id } })
  if (!doc) return new Response('Not found', { status: 404 })
  // Company-wide docs are visible to everyone; personal docs to the person and managers.
  if (doc.employeeId && !can(me, 'MANAGER') && doc.employeeId !== me.employeeId) return new Response('Not found', { status: 404 })
  return new Response(new Uint8Array(doc.data), {
    headers: {
      'Content-Type': doc.mimeType,
      'Content-Length': String(doc.size),
      'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(doc.name)}`,
      'X-Content-Type-Options': 'nosniff',
    },
  })
}
