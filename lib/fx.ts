/**
 * Live exchange rates. Once a day (the /api/cron run, or Refresh on Admin ›
 * Integrations) Befound fetches rates from ExchangeRate-API's free open
 * endpoint (no key; attribution required) and stores them in FxRate. Every
 * conversion (lib/money.ts toUsd) uses the stored rate, and falls back to the
 * fixed planning rate when a currency has no live rate yet. FX_LIVE=false turns
 * fetching off.
 */
import { db } from './db'
import { setLiveRates, USD_PER } from './money'

export const FX_SOURCE = { name: 'ExchangeRate-API', url: 'https://www.exchangerate-api.com', endpoint: 'https://open.er-api.com/v6/latest/USD' }
export const fxLive = () => process.env.FX_LIVE !== 'false'

let loadedAt = 0
let asOf: Date | null = null

/** Load stored rates into memory (cached for 10 minutes). Cheap; call before converting. */
export async function ensureRates(force = false) {
  if (!force && Date.now() - loadedAt < 600_000) return asOf
  const rows = await db.fxRate.findMany()
  setLiveRates(Object.fromEntries(rows.map((r) => [r.currency, Number(r.usdPer)])))
  asOf = rows.length ? rows.reduce((a, r) => (r.asOf > a ? r.asOf : a), rows[0].asOf) : null
  loadedAt = Date.now()
  return asOf
}

/** Fetch today's rates and store them. Returns how many currencies were updated. */
export async function refreshRates(): Promise<{ updated: number; asOf: Date } | { error: string }> {
  if (!fxLive()) return { error: 'Live rates are turned off (FX_LIVE=false), so Befound uses its planning rates.' }
  let body: { result?: string; rates?: Record<string, number>; time_last_update_unix?: number; 'error-type'?: string }
  try {
    const res = await fetch(FX_SOURCE.endpoint, { signal: AbortSignal.timeout(15_000) })
    body = await res.json()
    if (!res.ok || body.result !== 'success' || !body.rates) return { error: `${FX_SOURCE.name} answered ${res.status}${body['error-type'] ? `: ${body['error-type']}` : ''}` }
  } catch (e) {
    return { error: `Couldn’t reach ${FX_SOURCE.name}: ${e instanceof Error ? e.message : e}` }
  }
  const when = new Date((body.time_last_update_unix ?? Date.now() / 1000) * 1000)
  // Rates come as units per USD; store USD per unit, and only for currencies Befound knows or that look sane.
  const rows = Object.entries(body.rates).filter(([c, r]) => /^[A-Z]{3}$/.test(c) && r > 0 && Number.isFinite(r))
  await db.$transaction(rows.map(([currency, perUsd]) => db.fxRate.upsert({
    where: { currency },
    create: { currency, usdPer: 1 / perUsd, asOf: when, source: FX_SOURCE.name },
    update: { usdPer: 1 / perUsd, asOf: when, source: FX_SOURCE.name },
  })))
  await ensureRates(true)
  return { updated: rows.length, asOf: when }
}

/** For the UI: where today's numbers come from. */
export async function ratesStatus() {
  const at = await ensureRates()
  const stale = !at || Date.now() - at.getTime() > 3 * 86_400_000
  return { live: Boolean(at), asOf: at, stale, planningCurrencies: Object.keys(USD_PER).length }
}
