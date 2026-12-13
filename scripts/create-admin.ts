/** Usage: pnpm tsx scripts/create-admin.ts <email> "<name>"  (prompts for a password) */
import { createInterface } from 'node:readline/promises'
import { PrismaClient } from '@prisma/client'
import bcrypt from 'bcryptjs'

async function main() {
  const [email, name] = process.argv.slice(2)
  if (!email || !name) throw new Error('Usage: pnpm tsx scripts/create-admin.ts <email> "<name>"')
  const rl = createInterface({ input: process.stdin, output: process.stdout })
  const pw = await rl.question('Password (min 12 characters): ')
  rl.close()
  if (pw.length < 12) throw new Error('Password must be at least 12 characters')
  const db = new PrismaClient()
  await db.user.upsert({
    where: { email: email.toLowerCase() },
    create: { email: email.toLowerCase(), name, role: 'ADMIN', passwordHash: await bcrypt.hash(pw, 12) },
    update: { name, role: 'ADMIN', passwordHash: await bcrypt.hash(pw, 12) },
  })
  await db.$disconnect()
  console.log(`Admin ready: ${email}`)
}
main().catch((e) => { console.error(e.message); process.exit(1) })
