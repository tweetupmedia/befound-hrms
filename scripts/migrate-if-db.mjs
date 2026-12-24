// Runs `prisma migrate deploy` during Vercel builds when a database is configured.
// Preview builds skip it unless MIGRATE_ON_PREVIEW=1, so only production changes the schema.
// Neon (and other poolers) can stall migrations, so use the direct connection when one is provided.
import { execSync } from 'node:child_process'

const env = process.env.VERCEL_ENV
if (!process.env.DATABASE_URL) {
  console.log('[migrate] DATABASE_URL not set, skipping migrations. Connect a database, then redeploy.')
} else if (env && env !== 'production' && process.env.MIGRATE_ON_PREVIEW !== '1') {
  console.log(`[migrate] ${env} build, skipping migrations`)
} else {
  const direct = process.env.DATABASE_URL_UNPOOLED
  if (direct) console.log('[migrate] using the unpooled connection')
  execSync('prisma migrate deploy', {
    stdio: 'inherit',
    env: direct ? { ...process.env, DATABASE_URL: direct } : process.env,
  })
}
