'use server'

import { redirect } from 'next/navigation'
import { z } from 'zod'
import { db } from '@/lib/db'
import { createSession, hashPassword } from '@/lib/auth'

const Setup = z.object({
  name: z.string().trim().min(2, 'Enter your name'),
  email: z.string().trim().toLowerCase().email('Enter a valid email'),
  password: z.string().min(12, 'Use at least 12 characters'),
})

/** Creates the first admin. Only works while there are no users at all. */
export async function setupAdmin(_: { error?: string } | undefined, form: FormData) {
  const p = Setup.safeParse(Object.fromEntries(form.entries()))
  if (!p.success) return { error: p.error.issues[0].message }
  const user = await db.$transaction(async (tx) => {
    if ((await tx.user.count()) > 0) return null
    return tx.user.create({ data: { name: p.data.name, email: p.data.email, role: 'ADMIN', passwordHash: await hashPassword(p.data.password) } })
  }, { isolationLevel: 'Serializable' })
  if (!user) redirect('/login')
  await createSession(user.id)
  redirect('/')
}
