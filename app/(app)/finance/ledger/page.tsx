import { requirePermission } from '@/lib/auth'
import { db } from '@/lib/db'
import { fmtDate } from '@/lib/dates'
import { usd } from '@/lib/format'
import { accountCodes, unmapped } from '@/lib/accounting'

export const metadata = { title: 'General ledger' }
export const dynamic = 'force-dynamic'

export default async function Ledger() {
  await requirePermission('finance.view')
  const entries = await db.ledgerEntry.findMany({ orderBy: [{ date: 'desc' }, { createdAt: 'desc' }], take: 300 })
  const byAccount = new Map<string, number>()
  for (const e of entries) {
    byAccount.set(e.debit, (byAccount.get(e.debit) ?? 0) + Number(e.amountUsd))
    byAccount.set(e.credit, (byAccount.get(e.credit) ?? 0) - Number(e.amountUsd))
  }
  const missing = unmapped(entries, accountCodes())
  const accounts = [...byAccount.entries()].sort((a, b) => Math.abs(b[1]) - Math.abs(a[1]))
  return (
    <>
      <div className="head"><h1>General ledger</h1></div>
      <p className="muted" style={{ marginTop: -10 }}>Journal entries are posted automatically when payroll is funded, a bill is paid or an invoice is settled. Export them to your accounting system for the close.</p>
      <section className="card pad export">
        <div>
          <h2>Export to accounting</h2>
          <p className="muted">A journal file ready to import into QuickBooks Online (Import data › Journal entries) or Xero (Manual journals › Import). Leave the dates empty for everything.</p>
          {missing.length ? <p className="muted small">Not matched to your chart of accounts yet: {missing.join(', ')}. Set ACCOUNTING_ACCOUNT_CODES to map them, or match them during import.</p> : null}
        </div>
        <form method="get" action="/api/export/ledger" className="exportform">
          <label>Format<select name="format" defaultValue="quickbooks"><option value="quickbooks">QuickBooks Online</option><option value="xero">Xero</option></select></label>
          <label>From<input type="date" name="from" /></label>
          <label>To<input type="date" name="to" /></label>
          <button className="btn p">Download CSV</button>
        </form>
      </section>
      <div className="grid wide">
        <section className="card scroll">
          <div className="t"><h2>Journal</h2></div>
          <table className="stack">
            <thead><tr><th>Date</th><th>Memo</th><th>Debit</th><th>Credit</th><th>Amount</th></tr></thead>
            <tbody>
              {entries.map((e) => (
                <tr key={e.id}>
                  <td data-l="Date">{fmtDate(e.date)}</td>
                  <td data-l="Memo">{e.memo}</td>
                  <td data-l="Debit">{e.debit}</td>
                  <td data-l="Credit">{e.credit}</td>
                  <td data-l="Amount">{usd(e.amountUsd)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {entries.length ? null : <p className="muted">No entries yet.</p>}
        </section>
        <section className="card">
          <div className="t"><h2>Balances</h2></div>
          {accounts.map(([a, v]) => (
            <div className="row" key={a}><div className="grow"><p>{a}</p></div><b>{v < 0 ? `(${usd(-v)})` : usd(v)}</b></div>
          ))}
          <p className="muted" style={{ fontSize: 13, marginBottom: 0 }}>Debits positive, credits in brackets, for the entries shown.</p>
        </section>
      </div>
    </>
  )
}
