/**
 * Currency conversion and payroll maths shared by the app and the seed script.
 * Live rates (lib/fx.ts) are used when loaded; USD_PER below are fixed planning
 * rates, the fallback for any currency without a live rate.
 */
export const USD_PER: Record<string, number> = {
  USD: 1, EUR: 1.08, GBP: 1.27, CAD: 0.73, AUD: 0.66, NZD: 0.6, SGD: 0.74, JPY: 0.0067, INR: 0.012,
  NGN: 0.00065, GHS: 0.08, KES: 0.0077, ZAR: 0.055, MAD: 0.1, EGP: 0.02, MXN: 0.055, BRL: 0.18,
  AED: 0.27, CHF: 1.13, SEK: 0.095, PLN: 0.25, PHP: 0.017, PKR: 0.0036,
}

let LIVE: Record<string, number> = {}
/** Set by lib/fx.ts from the stored daily rates. */
export function setLiveRates(r: Record<string, number>) { LIVE = r }
export const rateFor = (currency: string): number | undefined => (currency.toUpperCase() === 'USD' ? 1 : LIVE[currency.toUpperCase()] ?? USD_PER[currency.toUpperCase()])

export function toUsd(amount: number, currency: string | null | undefined): number | null {
  if (!currency) return null
  const r = rateFor(currency)
  return r == null ? null : Math.round(amount * r * 100) / 100
}

export type PayrollPerson = { status: string; startDate: Date; salaryAmount: number | null; salaryCurrency: string | null }

/** Who is paid in a cycle: active or onboarding people who start on or before pay day, with pay set. */
export function payrollTotals(people: PayrollPerson[], payDate: Date, reimbursementsUsd = 0) {
  let headcount = 0
  let salaries = 0
  const unknown: string[] = []
  for (const p of people) {
    if (!['ACTIVE', 'ONBOARDING'].includes(p.status) || p.startDate > payDate || p.salaryAmount == null) continue
    const usd = toUsd(p.salaryAmount, p.salaryCurrency)
    if (usd == null) { unknown.push(p.salaryCurrency ?? '?'); continue }
    headcount++
    salaries += usd
  }
  const round = (n: number) => Math.round(n * 100) / 100
  return { headcount, salariesUsd: round(salaries), reimbursementsUsd: round(reimbursementsUsd), totalUsd: round(salaries + reimbursementsUsd), unknownCurrencies: unknown }
}

/** Expense policy: claims above these amounts (USD) also need finance approval. */
export const EXPENSE_LIMITS: Record<string, number> = {
  Travel: 1500, Meals: 100, Equipment: 800, Software: 300, Training: 1000, Other: 250,
}
export const EXPENSE_CATEGORIES = Object.keys(EXPENSE_LIMITS)

export function expensePolicy(category: string, amountUsd: number) {
  const limit = EXPENSE_LIMITS[category] ?? EXPENSE_LIMITS.Other
  return { limit, over: amountUsd > limit }
}
