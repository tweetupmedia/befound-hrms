import { getUser } from '@/lib/auth'
import { db } from '@/lib/db'
import { has } from '@/lib/permissions'
import { audit, actorOf } from '@/lib/audit'
import { accountCodes, journalCsv, type Format } from '@/lib/accounting'

export const dynamic = 'force-dynamic'
const DAY = /^\d{4}-\d{2}-\d{2}$/

/** GET /api/export/ledger?format=quickbooks|xero&from=YYYY-MM-DD&to=YYYY-MM-DD */
export async function GET(req: Request) {
  const me = await getUser()
  if (!me) return new Response('Sign in first', { status: 401 })
  if (!has(me, 'finance.view')) return new Response('Not allowed', { status: 403 })
  const q = new URL(req.url).searchParams
  const format = q.get('format') as Format
  if (format !== 'quickbooks' && format !== 'xero') return new Response('Choose quickbooks or xero', { status: 400 })
  const from = q.get('from'), to = q.get('to')
  const where = { date: { ...(from && DAY.test(from) ? { gte: new Date(from) } : {}), ...(to && DAY.test(to) ? { lte: new Date(to) } : {}) } }
  const rows = await db.ledgerEntry.findMany({ where, orderBy: [{ date: 'asc' }, { createdAt: 'asc' }] })
  const csv = journalCsv(rows.map((r) => ({ ...r, amountUsd: Number(r.amountUsd) })), format, accountCodes())
  await audit({ actor: actorOf(me), action: 'ledger.exported', area: 'FINANCE', entityType: 'LedgerEntry', entityId: 'export', summary: `Exported ${rows.length} journal entries for ${format === 'xero' ? 'Xero' : 'QuickBooks'}${from || to ? ` (${from ?? '…'} to ${to ?? '…'})` : ''}` })
  return new Response(csv, {
    headers: {
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': `attachment; filename="befound-journal-${format}-${new Date().toISOString().slice(0, 10)}.csv"`,
      'X-Content-Type-Options': 'nosniff',
    },
  })
}
