// Runs `prisma migrate deploy` during Vercel builds when a database is configured.
// Preview builds skip it unless MIGRATE_ON_PREVIEW=1, so only production changes the schema.
import { execSync } from 'node:child_process'

const env = process.env.VERCEL_ENV
if (!process.env.DATABASE_URL) {
  console.log('[migrate] DATABASE_URL not set, skipping migrations')
} else if (env && env !== 'production' && process.env.MIGRATE_ON_PREVIEW !== '1') {
  console.log(`[migrate] ${env} build, skipping migrations`)
} else {
  execSync('prisma migrate deploy', { stdio: 'inherit' })
}
