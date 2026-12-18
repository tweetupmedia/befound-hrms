/**
 * Slows down password guessing. Five wrong passwords for one email, or thirty
 * from one network address, within 15 minutes lock sign-in for that email or
 * address until the window passes. A correct password resets the email count.
 */
import { db } from './db'
import { audit, SYSTEM } from './audit'

export const LIMITS = { windowMs: 15 * 60_000, perEmail: 5, perIp: 30 }

export async function lockedFor(email: string, ip: string, now = new Date()): Promise<number> {
  const since = new Date(now.getTime() - LIMITS.windowMs)
  const lastOk = await db.loginAttempt.findFirst({ where: { email, ok: true, createdAt: { gte: since } }, orderBy: { createdAt: 'desc' } })
  const from = lastOk?.createdAt ?? since
  const [byEmail, byIp] = await Promise.all([
    db.loginAttempt.findMany({ where: { email, ok: false, createdAt: { gt: from } }, orderBy: { createdAt: 'asc' }, select: { createdAt: true } }),
    db.loginAttempt.findMany({ where: { ip, ok: false, createdAt: { gt: since } }, orderBy: { createdAt: 'asc' }, select: { createdAt: true } }),
  ])
  // Locked until the oldest attempt that counts towards the limit leaves the window.
  const until = (list: { createdAt: Date }[], limit: number) => (list.length >= limit ? list[list.length - limit].createdAt.getTime() + LIMITS.windowMs : 0)
  const end = Math.max(until(byEmail, LIMITS.perEmail), until(byIp, LIMITS.perIp))
  return end > now.getTime() ? Math.ceil((end - now.getTime()) / 60_000) : 0
}

export async function recordAttempt(email: string, ip: string, ok: boolean) {
  await db.loginAttempt.create({ data: { email, ip, ok } })
  if (ok) return
  const minutes = await lockedFor(email, ip)
  if (minutes) {
    await audit({ actor: SYSTEM, action: 'login.locked', entityType: 'User', entityId: email, summary: `Sign-in locked for ${email} after repeated wrong passwords (from ${ip}), for ${minutes} min` })
  }
}
