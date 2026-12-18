'use server'

import { redirect } from 'next/navigation'
import { z } from 'zod'
import { db } from '@/lib/db'
import { createSession, verifyPassword } from '@/lib/auth'

const DUMMY_HASH = '$2b$12$NNa6mb0GWeBV2xG6.s0xFOCSGlfafrXhIQhB1WNPC42TSmxAlRCti'

const Login = z.object({ email: z.string().trim().toLowerCase().email(), password: z.string().min(1) })

export async function login(_: { error?: string } | undefined, form: FormData) {
  const parsed = Login.safeParse({ email: form.get('email'), password: form.get('password') })
  if (!parsed.success) return { error: 'Enter your email and password.' }
  const user = await db.user.findUnique({ where: { email: parsed.data.email } })
  // Always run bcrypt so response time doesn't reveal whether the email exists.
  const ok = await verifyPassword(parsed.data.password, user?.passwordHash ?? DUMMY_HASH)
  if (!user || !ok) return { error: 'That email and password don’t match.' }
  if (user.disabled) return { error: 'This login has been turned off. Ask your admin if you think that’s a mistake.' }
  await createSession(user.id)
  redirect('/')
}
