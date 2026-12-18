import { timingSafeEqual } from 'node:crypto'
import { db } from '@/lib/db'
import { recheckContracts, sweepDue } from '@/lib/workflow/engine'
import { refreshRates } from '@/lib/fx'
import { esignReady } from '@/lib/integrations/esign'

/**
 * Daily jobs: runs scheduled workflow steps (a leaver's access removed on their
 * last day, a hire activated on their start date) even when nobody opens
 * Befound, refreshes exchange rates, re-checks contracts out for signature and
 * clears old sign-in attempts.
 * Vercel Cron calls it daily (vercel.json) with `Authorization: Bearer $CRON_SECRET`.
 */
export const dynamic = 'force-dynamic'

export async function GET(req: Request) {
  const secret = process.env.CRON_SECRET
  if (!secret) return Response.json({ error: 'Set CRON_SECRET to turn on scheduled steps.' }, { status: 503 })
  const got = Buffer.from(req.headers.get('authorization') ?? '')
  const want = Buffer.from(`Bearer ${secret}`)
  if (got.length !== want.length || !timingSafeEqual(got, want)) return Response.json({ error: 'Not allowed.' }, { status: 401 })
  let ran = 0
  for (let i = 0; i < 10; i++) {
    const n = await sweepDue()
    ran += n
    if (n < 20) break
  }
  const rates = await refreshRates()
  const contracts = esignReady() ? await recheckContracts() : 0
  await db.loginAttempt.deleteMany({ where: { createdAt: { lt: new Date(Date.now() - 30 * 86_400_000) } } })
  return Response.json({ ran, contracts, rates: 'error' in rates ? rates.error : `${rates.updated} currencies` })
}
