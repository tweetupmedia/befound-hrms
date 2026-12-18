// THROWAWAY DEMO ONLY (branch demo/vercel-demo, never merged to main).
// Loads the sample data during a Vercel build, but only when DEMO_SEED=yes and the
// database is empty or holds nothing but sample logins (*@befound.example).
import { execSync } from 'node:child_process'
import { PrismaClient } from '@prisma/client'

if (process.env.DEMO_SEED !== 'yes' || !process.env.DATABASE_URL) {
  console.log('[demo-seed] not enabled, skipping')
  process.exit(0)
}
const db = new PrismaClient()
const real = await db.user.count({ where: { NOT: { email: { endsWith: '@befound.example' } } } })
await db.$disconnect()
if (real) {
  console.error('[demo-seed] this database has real logins, refusing to wipe it')
  process.exit(1)
}
execSync('tsx prisma/seed.ts', { stdio: 'inherit' })
