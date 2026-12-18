/**
 * What workflows call. Each function checks whether its integration is set up:
 * if not, it does nothing outside Befound and returns a note saying so. Results
 * are saved as ExternalLinks so a retry never creates a second account,
 * signature request or payment.
 */
import type { Employee, SoftwareApp } from '@prisma/client'
import { db } from '@/lib/db'
import { findLink, IntegrationError, notConnected, saveLink, type IntegrationInfo } from './core'
import * as google from './google'
import * as slack from './slack'
import * as esign from './esign'
import * as wise from './wise'
import * as alerts from './alerts'

export { IntegrationError } from './core'
export const INTEGRATIONS: IntegrationInfo[] = [google.GOOGLE, slack.SLACK, esign.ESIGN, wise.WISE, alerts.EMAIL_ALERTS, alerts.SLACK_ALERTS]
export const PROVIDERS: Record<string, { info: IntegrationInfo; ready: () => boolean }> = {
  google: { info: google.GOOGLE, ready: google.googleReady },
  slack: { info: slack.SLACK, ready: slack.slackReady },
}

export async function testConnection(key: string): Promise<string> {
  const fn = { google: google.ping, slack: slack.ping, esign: esign.ping, wise: wise.ping, email: alerts.pingEmail, slack_alerts: alerts.pingSlack }[key]
  const info = INTEGRATIONS.find((i) => i.key === key)
  if (!fn || !info) throw new IntegrationError('Unknown integration.')
  if (!{ google: google.googleReady, slack: slack.slackReady, esign: esign.esignReady, wise: wise.wiseReady, email: alerts.emailReady, slack_alerts: alerts.slackAlertsReady }[key]!()) throw new IntegrationError(notConnected(info, 'there’s nothing to test yet'))
  return fn()
}

/* ------------------------------------------------------------- accounts */

type Person = Pick<Employee, 'id' | 'name' | 'email'>
type App = Pick<SoftwareApp, 'name' | 'provider'>

/** Create the person's account in the app's connected system. Returns a note, or null for apps without one. */
export async function provisionAccount(app: App, e: Person): Promise<string | null> {
  const p = app.provider ? PROVIDERS[app.provider] : undefined
  if (!p) return null
  if (!p.ready()) return notConnected(p.info, `no ${app.name} account was created for ${e.name}`)
  const key = { system: app.provider!, entityType: 'Employee', entityId: e.id, purpose: 'account' }
  const link = await findLink(key)
  if (link?.status === 'active') return `${app.name} account already exists`
  const r = app.provider === 'google' ? await google.createUser(e) : await slack.createUser(e)
  await saveLink(key, r.id, 'active')
  return r.created ? `${app.name} account created for ${e.email}` : `${app.name} account for ${e.email} already existed and is active`
}

export async function deprovisionAccount(app: App, e: Person): Promise<string | null> {
  const p = app.provider ? PROVIDERS[app.provider] : undefined
  if (!p) return null
  if (!p.ready()) return notConnected(p.info, `remove ${e.name}’s ${app.name} account by hand`)
  const key = { system: app.provider!, entityType: 'Employee', entityId: e.id, purpose: 'account' }
  const link = await findLink(key)
  if (app.provider === 'google') await google.suspendUser(link?.externalId ?? e.email)
  else {
    if (!link) return `No Slack account created by Befound for ${e.name}; check Slack by hand`
    await slack.deactivateUser(link.externalId)
  }
  await saveLink(key, link?.externalId ?? e.email, 'removed')
  return `${app.name} account ${app.provider === 'google' ? 'suspended' : 'deactivated'}`
}

/* ------------------------------------------------------------ contracts */

export type ContractState = { state: 'sent' | 'signed' | 'waiting' | 'declined' | 'none' | 'off'; note: string }

export async function sendContract(e: Person): Promise<ContractState> {
  if (!esign.esignReady()) return { state: 'off', note: notConnected(esign.ESIGN, 'send the contract yourself, then mark the next step done') }
  const key = { system: 'esign', entityType: 'Employee', entityId: e.id, purpose: 'contract' }
  const link = await findLink(key)
  if (link) return { state: 'sent', note: 'Contract already sent for signature' }
  const doc = await db.document.findFirst({ where: { employeeId: e.id, kind: 'CONTRACT' }, orderBy: { createdAt: 'desc' } })
  if (!doc) return { state: 'none', note: `Upload ${e.name}’s contract under Documents (type Contract), then run this again.` }
  const id = await esign.sendForSignature({
    title: `Employment agreement: ${e.name}`, signerName: e.name, signerEmail: e.email, fileName: doc.name, mimeType: doc.mimeType, data: doc.data,
    message: `Hi ${e.name.split(' ')[0]}, please review and sign your agreement with Befound.`,
  })
  await saveLink(key, id, 'waiting', { documentId: doc.id })
  return { state: 'sent', note: `Sent ${doc.name} to ${e.email} for signature${esign.testMode() ? ' (Dropbox Sign test mode)' : ''}` }
}

export async function checkContract(e: Person): Promise<ContractState> {
  const key = { system: 'esign', entityType: 'Employee', entityId: e.id, purpose: 'contract' }
  const link = await findLink(key)
  if (!link) return { state: 'none', note: 'No e-signature request. Mark this done once the contract is signed.' }
  if (link.status === 'signed') return { state: 'signed', note: 'Signed' }
  if (!esign.esignReady()) return { state: 'off', note: notConnected(esign.ESIGN, 'Befound can’t check the signature') }
  const s = await esign.status(link.externalId)
  if (s === 'signed') {
    const pdf = await esign.signedPdf(link.externalId)
    await db.document.create({ data: { name: `Employment agreement, ${e.name} (signed).pdf`, kind: 'CONTRACT', mimeType: 'application/pdf', size: pdf.length, data: pdf, employeeId: e.id, uploadedBy: 'Dropbox Sign' } })
    await saveLink(key, link.externalId, 'signed')
    return { state: 'signed', note: 'Signed; the signed copy is in Documents' }
  }
  await saveLink(key, link.externalId, s)
  return s === 'declined'
    ? { state: 'declined', note: `${e.name} declined to sign. Talk to them, then send a new contract.` }
    : { state: 'waiting', note: `Waiting for ${e.name} to sign. Befound updates this when they sign.` }
}

/* ------------------------------------------------------------- payments */

/** Pay an approved bill to the vendor's Wise recipient. */
export async function payBill(b: { id: string; number: string; amountUsd: unknown }, v: { name: string; payoutRecipientId: string | null }) {
  if (!wise.wiseReady()) return { paidOutside: true, note: notConnected(wise.WISE, `pay ${v.name} from your bank; Befound has recorded it as paid`) }
  if (!v.payoutRecipientId) throw new IntegrationError(`${v.name} has no Wise recipient id. Add it with a bank details change, then release again.`)
  const key = { system: 'wise', entityType: 'Bill', entityId: b.id, purpose: 'payment' }
  const done = await findLink(key)
  if (done) return { paidOutside: false, note: `Already sent (Wise transfer ${done.externalId})` }
  if (wise.sourceCurrency() !== 'USD') throw new IntegrationError('Bills are in USD; set WISE_SOURCE_CURRENCY to USD or pay this one by hand.')
  const r = await wise.pay({ key: `bill:${b.id}`, recipientId: v.payoutRecipientId, sourceAmount: Number(b.amountUsd), reference: `Befound ${b.number}` })
  await saveLink(key, r.transferId, r.status)
  return { paidOutside: false, note: r.note }
}

/**
 * Payroll payouts Befound can make itself: contractors' monthly pay and
 * approved expense reimbursements, to people with a Wise recipient. EOR and
 * employee salaries are paid by the EOR partner or payroll provider (they
 * need tax and deductions), so they are listed, not paid.
 */
export async function payPayroll(cycle: { id: string; period: string; payDate: Date }) {
  if (!wise.wiseReady()) return { sent: 0, skipped: [] as string[], note: notConnected(wise.WISE, 'pay contractors and reimbursements from your bank') }
  const [contractors, claims] = await Promise.all([
    db.employee.findMany({ where: { hireType: 'CONTRACTOR', status: { in: ['ACTIVE', 'ONBOARDING'] }, startDate: { lte: cycle.payDate }, salaryAmount: { not: null } } }),
    db.expenseClaim.findMany({ where: { payrollPeriod: cycle.period, status: { in: ['APPROVED', 'REIMBURSED'] } }, include: { employee: true } }),
  ])
  const items = [
    ...contractors.map((c) => ({ entityType: 'Employee', entityId: c.id, who: c, amount: Number(c.salaryAmount), currency: c.salaryCurrency ?? 'USD', ref: `Befound ${cycle.period}` })),
    ...claims.map((x) => ({ entityType: 'ExpenseClaim', entityId: x.id, who: x.employee, amount: Number(x.amount), currency: x.currency, ref: `Befound expenses ${cycle.period}` })),
  ]
  let sent = 0
  const skipped: string[] = []
  const failed: string[] = []
  for (const it of items) {
    const key = { system: 'wise', entityType: it.entityType, entityId: it.entityId, purpose: `payroll:${cycle.period}` }
    if (await findLink(key)) { sent++; continue }
    if (!it.who.payoutRecipientId) { skipped.push(it.who.name); continue }
    try {
      const r = await wise.pay({ key: `${it.entityType}:${it.entityId}:${cycle.period}`, recipientId: it.who.payoutRecipientId, targetAmount: it.amount, targetCurrency: it.currency, reference: it.ref })
      await saveLink(key, r.transferId, r.status)
      sent++
    } catch (e) {
      failed.push(`${it.who.name}: ${e instanceof Error ? e.message : e}`)
    }
  }
  const parts = [`${sent} Wise payment${sent === 1 ? '' : 's'} created`]
  if (skipped.length) parts.push(`no Wise recipient for ${[...new Set(skipped)].join(', ')}, pay them by hand`)
  if (failed.length) parts.push(`failed: ${failed.join('; ')}`)
  return { sent, skipped, failed, note: parts.join('; ') }
}
