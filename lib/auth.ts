import 'server-only'
import { cookies } from 'next/headers'
import { redirect } from 'next/navigation'
import { cache } from 'react'
import { randomBytes, createHash } from 'node:crypto'
import bcrypt from 'bcryptjs'
import type { Role } from '@prisma/client'
import { db } from './db'
import { has, type Permission } from './permissions'

const COOKIE = 'bf_session'
const TTL_MS = 1000 * 60 * 60 * 24 * 14 // 14 days

const hashToken = (t: string) => createHash('sha256').update(t).digest('hex')

export const hashPassword = (pw: string) => bcrypt.hash(pw, 12)
export const verifyPassword = (pw: string, hash: string) => bcrypt.compare(pw, hash)

export async function createSession(userId: string) {
  const token = randomBytes(32).toString('base64url')
  const expiresAt = new Date(Date.now() + TTL_MS)
  await db.session.create({ data: { id: hashToken(token), userId, expiresAt } })
  const jar = await cookies()
  jar.set(COOKIE, token, {
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production',
    path: '/',
    expires: expiresAt,
  })
}

export async function destroySession() {
  const jar = await cookies()
  const token = jar.get(COOKIE)?.value
  if (token) await db.session.deleteMany({ where: { id: hashToken(token) } })
  jar.delete(COOKIE)
}

export const getUser = cache(async () => {
  const token = (await cookies()).get(COOKIE)?.value
  if (!token) return null
  const s = await db.session.findUnique({
    where: { id: hashToken(token) },
    include: { user: { select: { id: true, name: true, email: true, role: true, employeeId: true, grants: true, disabled: true } } },
  })
  if (!s || s.expiresAt < new Date() || s.user.disabled) return null
  return s.user
})

export type SessionUser = NonNullable<Awaited<ReturnType<typeof getUser>>>

export async function requireUser(): Promise<SessionUser> {
  const u = await getUser()
  if (!u) redirect('/login')
  return u
}

const RANK: Record<Role, number> = { EMPLOYEE: 0, MANAGER: 1, ADMIN: 2 }
export const can = (u: SessionUser, min: Role) => RANK[u.role] >= RANK[min]

export async function requireRole(min: Role): Promise<SessionUser> {
  const u = await requireUser()
  if (!can(u, min)) redirect('/?denied=1')
  return u
}

export async function requirePermission(p: Permission): Promise<SessionUser> {
  const u = await requireUser()
  if (!has(u, p)) redirect('/?denied=1')
  return u
}
