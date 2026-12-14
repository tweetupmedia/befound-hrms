/** Date-only helpers. All "date" values are stored as UTC midnight (Postgres DATE). */

export function parseDateOnly(s: string): Date {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) throw new Error(`Invalid date: ${s}`)
  const [y, m, d] = s.split('-').map(Number)
  const dt = new Date(Date.UTC(y, m - 1, d))
  if (dt.getUTCMonth() !== m - 1) throw new Error(`Invalid date: ${s}`)
  return dt
}

export function toDateOnly(d: Date): string {
  return d.toISOString().slice(0, 10)
}

/** Today's date (in the given IANA zone) as a UTC-midnight Date. */
export function todayUtc(timeZone = 'UTC', now = new Date()): Date {
  const s = new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(now)
  return parseDateOnly(s)
}

/** Working days (Mon–Fri) between two dates, inclusive. */
export function workingDays(start: Date, end: Date): number {
  if (end < start) return 0
  let n = 0
  for (let t = start.getTime(); t <= end.getTime(); t += 86_400_000) {
    const wd = new Date(t).getUTCDay()
    if (wd !== 0 && wd !== 6) n++
  }
  return n
}

export function fmtDate(d: Date, opts: { year?: boolean } = {}): string {
  return d.toLocaleDateString('en-GB', {
    day: 'numeric',
    month: 'short',
    ...(opts.year === false ? {} : { year: 'numeric' }),
    timeZone: 'UTC',
  })
}

export function daysAgo(n: number, now = new Date()): Date {
  return new Date(now.getTime() - n * 86_400_000)
}
