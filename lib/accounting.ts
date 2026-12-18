/**
 * Journal export for QuickBooks Online and Xero. Pure functions: ledger entries
 * in, CSV text out. Each Befound entry (one debit, one credit) becomes one
 * balanced two-line journal. Account names map to your chart of accounts with
 * ACCOUNTING_ACCOUNT_CODES, e.g. {"Salaries and wages":"477","Cash":"090"};
 * unmapped accounts go out under their Befound name.
 */
export type Entry = { id: string; date: Date; debit: string; credit: string; amountUsd: number; memo: string }
export type Format = 'quickbooks' | 'xero'

export function accountCodes(raw = process.env.ACCOUNTING_ACCOUNT_CODES): Record<string, string> {
  if (!raw) return {}
  try {
    const v = JSON.parse(raw)
    return v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, c]) => [k, String(c)])) : {}
  } catch { return {} }
}

const cell = (v: string | number) => {
  const s = String(v)
  // Quote when needed, and stop spreadsheet formula injection.
  const safe = /^[=+\-@\t\r]/.test(s) && !/^-?\d+(\.\d+)?$/.test(s) ? `'${s}` : s
  return /[",\n\r]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe
}
const row = (cells: (string | number)[]) => cells.map(cell).join(',')
const pad = (n: number) => String(n).padStart(2, '0')
const us = (d: Date) => `${pad(d.getUTCMonth() + 1)}/${pad(d.getUTCDate())}/${d.getUTCFullYear()}`
const intl = (d: Date) => `${pad(d.getUTCDate())}/${pad(d.getUTCMonth() + 1)}/${d.getUTCFullYear()}`
const amt = (n: number) => n.toFixed(2)

export function journalCsv(entries: Entry[], format: Format, codes: Record<string, string> = {}): string {
  const acct = (name: string) => codes[name] ?? name
  if (format === 'quickbooks') {
    // QuickBooks Online › Settings › Import data › Journal entries (date format MM/DD/YYYY).
    const lines = [row(['Journal No', 'Journal Date', 'Account', 'Debits', 'Credits', 'Description', 'Currency'])]
    for (const e of entries) {
      const no = `BF-${e.id.slice(-8)}`
      lines.push(row([no, us(e.date), acct(e.debit), amt(e.amountUsd), '', e.memo, 'USD']))
      lines.push(row([no, us(e.date), acct(e.credit), '', amt(e.amountUsd), e.memo, 'USD']))
    }
    return lines.join('\r\n') + '\r\n'
  }
  // Xero › Accounting › Manual journals › Import (positive = debit, negative = credit; date DD/MM/YYYY).
  const lines = [row(['*Narration', '*Date', 'Description', '*AccountCode', '*TaxRate', '*Amount'])]
  for (const e of entries) {
    const narration = `${e.memo} (BF-${e.id.slice(-8)})`
    lines.push(row([narration, intl(e.date), e.memo, acct(e.debit), 'Tax Exempt', amt(e.amountUsd)]))
    lines.push(row([narration, intl(e.date), e.memo, acct(e.credit), 'Tax Exempt', amt(-e.amountUsd)]))
  }
  return lines.join('\r\n') + '\r\n'
}

/** Accounts used in these entries that have no code mapped. */
export function unmapped(entries: Pick<Entry, 'debit' | 'credit'>[], codes: Record<string, string>) {
  return [...new Set(entries.flatMap((e) => [e.debit, e.credit]))].filter((a) => !codes[a]).sort()
}
