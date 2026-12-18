import { timingSafeEqual } from 'node:crypto'
import { sweepDue } from '@/lib/workflow/engine'

/**
 * Runs scheduled workflow steps (a leaver's access removed on their last day, a
 * hire activated on their start date) even when nobody opens Befound that day.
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
  return Response.json({ ran })
}
