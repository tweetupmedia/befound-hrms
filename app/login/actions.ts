'use server'

import { headers } from 'next/headers'
import { redirect } from 'next/navigation'
import { z } from 'zod'
import { db } from '@/lib/db'
import { createSession, verifyPassword } from '@/lib/auth'
import { lockedFor, recordAttempt } from '@/lib/login-limit'

const DUMMY_HASH = '$2b$12$NNa6mb0GWeBV2xG6.s0xFOCSGlfafrXhIQhB1WNPC42TSmxAlRCti'

const Login = z.object({ email: z.string().trim().toLowerCase().email(), password: z.string().min(1) })

async function clientIp() {
  const h = await headers()
  return (h.get('x-real-ip') ?? h.get('x-forwarded-for')?.split(',')[0] ?? 'unknown').trim().slice(0, 64)
}

export async function login(_: { error?: string } | undefined, form: FormData) {
  const parsed = Login.safeParse({ email: form.get('email'), password: form.get('password') })
  if (!parsed.success) return { error: 'Enter your email and password.' }
  const { email } = parsed.data
  const ip = await clientIp()
  const wait = await lockedFor(email, ip)
  if (wait) return { error: `Too many sign-in attempts. Try again in ${wait} minute${wait === 1 ? '' : 's'}, or ask your admin to reset your password.` }
  const user = await db.user.findUnique({ where: { email } })
  // Always run bcrypt so response time doesn't reveal whether the email exists.
  const ok = await verifyPassword(parsed.data.password, user?.passwordHash ?? DUMMY_HASH)
  await recordAttempt(email, ip, Boolean(user && ok))
  if (!user || !ok) return { error: 'That email and password don’t match.' }
  if (user.disabled) return { error: 'This login has been turned off. Ask your admin if you think that’s a mistake.' }
  await createSession(user.id)
  redirect('/')
}
