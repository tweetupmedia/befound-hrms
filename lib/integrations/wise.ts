/**
 * Payments through Wise Business. Bank details live in Wise as recipients;
 * Befound stores only the recipient id. Befound creates the quote and transfer
 * after the approvals in its workflow. Transfers are funded from the Wise
 * balance only when WISE_AUTO_FUND=true; otherwise someone funds them in Wise,
 * which is a final human check. Sandbox until WISE_ENV=production.
 */
import { call, configured, env, IntegrationError, stableUuid, type IntegrationInfo } from './core'

export const WISE: IntegrationInfo = {
  key: 'wise', name: 'Wise Business', does: 'Pays approved bills, contractors and expense reimbursements to recipients saved in Wise.',
  docs: 'https://docs.wise.com/api-docs/guides/payouts/send-money',
  env: [
    { name: 'WISE_API_TOKEN', required: true, secret: true, help: 'Personal or business API token from Wise › Settings › API tokens.' },
    { name: 'WISE_PROFILE_ID', required: true, help: 'Your business profile id.' },
    { name: 'WISE_ENV', required: false, help: 'sandbox (default) or production.' },
    { name: 'WISE_SOURCE_CURRENCY', required: false, help: 'Balance currency payments come from. Default USD.' },
    { name: 'WISE_AUTO_FUND', required: false, help: 'true to fund transfers from the balance straight away. Default: leave them for someone to fund in Wise.' },
  ],
  mode: () => `${production() ? 'Production' : 'Sandbox'}, ${autoFund() ? 'funded automatically from the balance' : 'funded by a person in Wise'}`,
}

const production = () => env('WISE_ENV')?.toLowerCase() === 'production'
const autoFund = () => env('WISE_AUTO_FUND')?.toLowerCase() === 'true'
const base = () => (production() ? 'https://api.wise.com' : 'https://api.sandbox.transferwise.tech')
const headers = () => ({ Authorization: `Bearer ${env('WISE_API_TOKEN')}`, 'Content-Type': 'application/json' })
const profile = () => env('WISE_PROFILE_ID')!
export const sourceCurrency = () => (env('WISE_SOURCE_CURRENCY') ?? 'USD').toUpperCase()

export async function recipientCurrency(recipientId: string) {
  const r = await call<{ currency: string }>('Wise', `${base()}/v1/accounts/${encodeURIComponent(recipientId)}`, { headers: headers() })
  return r.currency.toUpperCase()
}

export type Payout = { key: string; recipientId: string; reference: string } & ({ sourceAmount: number } | { targetAmount: number; targetCurrency: string })
export type PayoutResult = { transferId: string; status: 'funded' | 'awaiting_funding'; note: string }

/** Create (and maybe fund) one transfer. `key` makes retries return the same transfer. */
export async function pay(p: Payout): Promise<PayoutResult> {
  const target = 'targetCurrency' in p ? p.targetCurrency.toUpperCase() : await recipientCurrency(p.recipientId)
  const quote = await call<{ id: string }>('Wise', `${base()}/v3/profiles/${profile()}/quotes`, {
    method: 'POST', headers: headers(),
    body: JSON.stringify({
      sourceCurrency: sourceCurrency(), targetCurrency: target, targetAccount: Number(p.recipientId) || p.recipientId, preferredPayIn: 'BALANCE',
      ...('sourceAmount' in p ? { sourceAmount: p.sourceAmount } : { targetAmount: p.targetAmount }),
    }),
  })
  const transfer = await call<{ id: number }>('Wise', `${base()}/v1/transfers`, {
    method: 'POST', headers: headers(),
    body: JSON.stringify({ targetAccount: Number(p.recipientId) || p.recipientId, quoteUuid: quote.id, customerTransactionId: stableUuid(p.key), details: { reference: p.reference.slice(0, 35) } }),
  })
  const transferId = String(transfer.id)
  if (!autoFund()) return { transferId, status: 'awaiting_funding', note: `Wise transfer ${transferId} created; fund it in Wise to send it` }
  const f = await call<{ status: string; errorCode?: string }>('Wise', `${base()}/v3/profiles/${profile()}/transfers/${transferId}/payments`, { method: 'POST', headers: headers(), body: JSON.stringify({ type: 'BALANCE' }) })
  if (f.status !== 'COMPLETED') throw new IntegrationError(`Wise created transfer ${transferId} but couldn’t fund it${f.errorCode ? ` (${f.errorCode})` : ''}. Top up the balance and try again.`)
  return { transferId, status: 'funded', note: `Sent with Wise (transfer ${transferId})` }
}

export async function ping() {
  const r = await call<{ id: number; type: string }[]>('Wise', `${base()}/v2/profiles`, { headers: headers() })
  const ok = r.some((x) => String(x.id) === profile())
  if (!ok) throw new IntegrationError(`Connected, but profile ${profile()} isn’t one of this token’s profiles.`)
  return `Connected to profile ${profile()} (${production() ? 'production' : 'sandbox'})`
}

export const wiseReady = () => configured(WISE)
