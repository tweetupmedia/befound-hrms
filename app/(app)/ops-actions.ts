'use server'

import { revalidatePath } from 'next/cache'
import { ensureRates, refreshRates } from '@/lib/fx'
import { recomputeOpenPayroll } from '@/lib/ops'
import { z } from 'zod'
import { db } from '@/lib/db'
import { requirePermission, requireUser } from '@/lib/auth'
import { actorOf, audit } from '@/lib/audit'
import { emit } from '@/lib/events'
import { actOnStep, cancelRun, type Decision } from '@/lib/workflow/engine'
import { has, isPermission, permissionsOf, type Permission } from '@/lib/permissions'
import { setSetting } from '@/lib/settings'
import { label } from '@/lib/format'
import { parseDateOnly, todayUtc } from '@/lib/dates'
import { EXPENSE_CATEGORIES, expensePolicy, toUsd } from '@/lib/money'
import type { FormState } from './actions'
import { revokeApp } from '@/lib/ops'
import { PROVIDERS, testConnection } from '@/lib/integrations'

const fd = (f: FormData) => Object.fromEntries(f.entries())
const dateStr = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Pick a date')
const amount = z.string().trim().transform((v) => v.replace(/,/g, '')).refine((v) => /^\d+(\.\d{1,2})?$/.test(v) && Number(v) > 0, 'Enter an amount above zero').transform(Number)
const currency = z.string().trim().toUpperCase().regex(/^[A-Z]{3}$/, 'Use a 3-letter currency code')
const fail = (e: unknown): FormState => ({ error: e instanceof Error ? e.message : 'Something went wrong.' })
const done = (msg: string): FormState => { revalidatePath('/', 'layout'); return { ok: msg } }

/* ------------------------------------------------------------ workflows */

const DECISIONS: Decision[] = ['approve', 'decline', 'complete', 'run', 'retry']

export async function stepAction(_: FormState, form: FormData): Promise<FormState> {
  const me = await requireUser()
  const decision = DECISIONS.find((d) => d === form.get('decision'))
  if (!decision) return { error: 'Unknown action.' }
  const r = await actOnStep(String(form.get('stepId')), decision, me, String(form.get('comment') ?? '').slice(0, 300) || undefined)
  if ('error' in r) return { error: r.error }
  return done({ approve: 'Approved.', decline: 'Declined.', complete: 'Marked done.', run: 'Ran it.', retry: 'Ran it again.' }[decision])
}

export async function cancelWorkflow(_: FormState, form: FormData): Promise<FormState> {
  const me = await requireUser()
  const r = await cancelRun(String(form.get('runId')), me, String(form.get('reason') ?? '') || undefined)
  if ('error' in r) return { error: r.error }
  return done('Workflow cancelled.')
}

/* ----------------------------------------------------------- offboarding */

const Leaving = z.object({ employeeId: z.string().min(1), lastDay: dateStr, reason: z.string().trim().max(300).optional(), newManagerId: z.string().optional() })

export async function startOffboarding(_: FormState, form: FormData): Promise<FormState> {
  const me = await requirePermission('people.offboard')
  const p = Leaving.safeParse(fd(form))
  if (!p.success) return { error: p.error.issues[0].message }
  const e = await db.employee.findUnique({ where: { id: p.data.employeeId }, include: { _count: { select: { reports: true } } } })
  if (!e) return { error: 'That person no longer exists.' }
  if (e.status === 'OFFBOARDED') return { error: `${e.name} is already offboarded.` }
  if (e._count.reports && !p.data.newManagerId) return { error: `${e.name} manages ${e._count.reports} people. Choose who they’ll report to.` }
  if (p.data.newManagerId === e.id) return { error: 'Pick someone else as the new manager.' }
  try {
    await emit({ type: 'employee.leaving', employeeId: e.id, lastDay: p.data.lastDay, reason: p.data.reason || undefined, newManagerId: p.data.newManagerId || null }, actorOf(me))
  } catch (err) { return fail(err) }
  return done('Offboarding started. HR, finance and IT have their steps.')
}

/* -------------------------------------------------------------- expenses */

const Expense = z.object({
  category: z.enum(EXPENSE_CATEGORIES as [string, ...string[]]), description: z.string().trim().min(3, 'Say what it was for').max(300),
  amount, currency, spentOn: dateStr,
})

export async function submitExpense(_: FormState, form: FormData): Promise<FormState> {
  const me = await requireUser()
  if (!me.employeeId) return { error: 'Your login isn’t linked to an employee profile, so there’s no one to reimburse.' }
  const p = Expense.safeParse(fd(form))
  if (!p.success) return { error: p.error.issues[0].message }
  await ensureRates()
  const usd = toUsd(p.data.amount, p.data.currency)
  if (usd == null) return { error: `Befound doesn’t have a rate for ${p.data.currency} yet. Use USD or a major currency.` }
  const spentOn = parseDateOnly(p.data.spentOn)
  if (spentOn > todayUtc()) return { error: 'The date is in the future.' }
  const claim = await db.expenseClaim.create({
    data: { employeeId: me.employeeId, category: p.data.category, description: p.data.description, amount: p.data.amount, currency: p.data.currency, amountUsd: usd, spentOn, overPolicy: expensePolicy(p.data.category, usd).over },
  })
  await emit({ type: 'expense.submitted', claimId: claim.id }, actorOf(me))
  return done(claim.overPolicy ? 'Sent. It’s over the policy limit, so finance approves it after your manager.' : 'Sent to your manager.')
}

/* --------------------------------------------------------- vendors, bills */

const recipient = z.string().trim().max(40).regex(/^[A-Za-z0-9-]*$/, 'A Wise recipient id is letters and numbers').optional().transform((v) => v || undefined)
const VendorIn = z.object({ name: z.string().trim().min(2).max(120), email: z.string().trim().email().optional().or(z.literal('')), account: z.string().trim().min(2).max(80), bankLast4: z.string().regex(/^\d{4}$/, 'Enter the last 4 digits of the account'), recipientId: recipient })

export async function addVendor(_: FormState, form: FormData): Promise<FormState> {
  const me = await requirePermission('finance.view')
  const p = VendorIn.safeParse(fd(form))
  if (!p.success) return { error: p.error.issues[0].message }
  if (await db.vendor.findUnique({ where: { name: p.data.name } })) return { error: 'A vendor with that name already exists.' }
  // A new vendor's bank details are checked like a change: held until a second person verifies them.
  const v = await db.vendor.create({ data: { name: p.data.name, email: p.data.email || null, account: p.data.account } })
  await audit({ actor: actorOf(me), action: 'vendor.created', area: 'FINANCE', entityType: 'Vendor', entityId: v.id, summary: `Added vendor ${v.name}` })
  await emit({ type: 'vendor.bank_change_requested', vendorId: v.id, last4: p.data.bankLast4, recipientId: p.data.recipientId }, actorOf(me))
  return done(`${v.name} added. Their bank details need verifying before anyone can pay them.`)
}

export async function changeVendorBank(_: FormState, form: FormData): Promise<FormState> {
  const me = await requirePermission('finance.view')
  const vendorId = String(form.get('vendorId'))
  const last4 = String(form.get('bankLast4') ?? '')
  if (!/^\d{4}$/.test(last4)) return { error: 'Enter the last 4 digits of the new account.' }
  const rid = recipient.safeParse(form.get('recipientId') ?? '')
  if (!rid.success) return { error: rid.error.issues[0].message }
  const open = await db.workflowRun.findFirst({ where: { kind: 'VENDOR_BANK_CHANGE', subjectId: vendorId, status: 'RUNNING' } })
  if (open) return { error: 'A bank change for this vendor is already waiting for verification.' }
  await emit({ type: 'vendor.bank_change_requested', vendorId, last4, recipientId: rid.data }, actorOf(me))
  return done('Bank change sent for verification. Payments to this vendor are on hold until then.')
}

const BillIn = z.object({ vendorId: z.string().min(1, 'Choose a vendor'), number: z.string().trim().min(1).max(60), description: z.string().trim().min(2).max(200), amountUsd: amount, dueDate: dateStr })

export async function addBill(_: FormState, form: FormData): Promise<FormState> {
  const me = await requirePermission('finance.view')
  const p = BillIn.safeParse(fd(form))
  if (!p.success) return { error: p.error.issues[0].message }
  if (await db.bill.findUnique({ where: { vendorId_number: { vendorId: p.data.vendorId, number: p.data.number } } })) return { error: 'That vendor already has a bill with this number.' }
  const b = await db.bill.create({ data: { ...p.data, dueDate: parseDateOnly(p.data.dueDate) } })
  await emit({ type: 'bill.received', billId: b.id }, actorOf(me))
  return done('Bill added and sent for approval.')
}

export async function setBudget(_: FormState, form: FormData): Promise<FormState> {
  const me = await requirePermission('finance.approve')
  const p = z.object({ department: z.string().trim().min(2).max(60), year: z.coerce.number().int().min(2000).max(2100), amountUsd: amount }).safeParse(fd(form))
  if (!p.success) return { error: p.error.issues[0].message }
  const b = await db.budget.upsert({ where: { department_year: { department: p.data.department, year: p.data.year } }, create: p.data, update: { amountUsd: p.data.amountUsd } })
  await audit({ actor: actorOf(me), action: 'budget.set', area: 'FINANCE', entityType: 'Budget', entityId: b.id, summary: `${p.data.department} ${p.data.year} people budget set to USD ${p.data.amountUsd}` })
  return done('Budget saved.')
}

/* -------------------------------------------------------------------- IT */

const AssetIn = z.object({ tag: z.string().trim().min(2).max(40), kind: z.enum(['LAPTOP', 'MONITOR', 'PHONE', 'OTHER']), model: z.string().trim().min(2).max(120), serial: z.string().trim().max(80).optional(), costUsd: z.string().optional() })

export async function addAsset(_: FormState, form: FormData): Promise<FormState> {
  const me = await requirePermission('it.manage')
  const p = AssetIn.safeParse(fd(form))
  if (!p.success) return { error: p.error.issues[0].message }
  if (await db.asset.findUnique({ where: { tag: p.data.tag } })) return { error: 'That asset tag is already used.' }
  const cost = p.data.costUsd && /^\d+(\.\d{1,2})?$/.test(p.data.costUsd) ? Number(p.data.costUsd) : null
  const a = await db.asset.create({ data: { ...p.data, serial: p.data.serial || null, costUsd: cost } })
  await audit({ actor: actorOf(me), action: 'asset.created', area: 'IT', entityType: 'Asset', entityId: a.id, summary: `Added ${a.model} (${a.tag}) to stock` })
  return done(`${a.tag} added to stock.`)
}

export async function updateAsset(_: FormState, form: FormData): Promise<FormState> {
  const me = await requirePermission('it.manage')
  const id = String(form.get('id'))
  const op = String(form.get('op'))
  const a = await db.asset.findUnique({ where: { id } })
  if (!a) return { error: 'That device no longer exists.' }
  if (op === 'assign') {
    const employeeId = String(form.get('employeeId') || '')
    if (!employeeId) return { error: 'Choose who gets it.' }
    await db.asset.update({ where: { id }, data: { employeeId, status: 'ASSIGNED' } })
  } else if (op === 'return') {
    await db.asset.update({ where: { id }, data: { employeeId: null, status: 'IN_STOCK' } })
  } else if (op === 'retire') {
    await db.asset.update({ where: { id }, data: { employeeId: null, status: 'RETIRED' } })
  } else return { error: 'Unknown action.' }
  await audit({ actor: actorOf(me), action: `asset.${op}`, area: 'IT', entityType: 'Asset', entityId: id, summary: `${op === 'assign' ? 'Assigned' : op === 'return' ? 'Returned to stock' : 'Retired'} ${a.model} (${a.tag})` })
  return done('Device updated.')
}

const AppIn = z.object({ name: z.string().trim().min(2).max(80), category: z.string().trim().min(2).max(60), seatCostUsd: z.string().optional(), defaultFor: z.string().optional(), sensitive: z.string().optional() })

export async function addApp(_: FormState, form: FormData): Promise<FormState> {
  const me = await requirePermission('it.manage')
  const p = AppIn.safeParse(fd(form))
  if (!p.success) return { error: p.error.issues[0].message }
  if (await db.softwareApp.findUnique({ where: { name: p.data.name } })) return { error: 'That app is already in the catalogue.' }
  const defaults = (p.data.defaultFor ?? '').split(',').map((s) => s.trim()).filter(Boolean)
  const seat = p.data.seatCostUsd && /^\d+(\.\d{1,2})?$/.test(p.data.seatCostUsd) ? Number(p.data.seatCostUsd) : 0
  const app = await db.softwareApp.create({ data: { name: p.data.name, category: p.data.category, seatCostUsd: seat, defaultFor: defaults, sensitive: Boolean(p.data.sensitive) } })
  await audit({ actor: actorOf(me), action: 'app.created', area: 'IT', entityType: 'SoftwareApp', entityId: app.id, summary: `Added ${app.name} to the app catalogue` })
  return done(`${app.name} added.`)
}

export async function requestAccess(_: FormState, form: FormData): Promise<FormState> {
  const me = await requireUser()
  const appId = String(form.get('appId') || '')
  const employeeId = String(form.get('employeeId') || me.employeeId || '')
  if (!appId) return { error: 'Choose an app.' }
  if (!employeeId) return { error: 'Your login isn’t linked to an employee profile.' }
  if (employeeId !== me.employeeId && !has(me, 'it.manage')) return { error: 'You can only request access for yourself.' }
  const cur = await db.appAccess.findUnique({ where: { appId_employeeId: { appId, employeeId } } })
  if (cur?.status === 'ACTIVE') return { error: 'They already have it.' }
  if (cur?.status === 'REQUESTED') return { error: 'That request is already waiting.' }
  await emit({ type: 'access.requested', employeeId, appId, reason: String(form.get('reason') ?? '').slice(0, 300) || undefined }, actorOf(me))
  return done('Request sent.')
}

export async function revokeAccess(_: FormState, form: FormData): Promise<FormState> {
  const me = await requirePermission('it.manage')
  const id = String(form.get('id'))
  const a = await db.appAccess.findUnique({ where: { id }, include: { app: true, employee: true } })
  if (!a || a.status === 'REVOKED') return { error: 'Already revoked.' }
  let r
  try { r = await revokeApp(id) } catch (e) { return fail(e) }
  await audit({ actor: actorOf(me), action: 'access.revoked', area: 'IT', entityType: 'SoftwareApp', entityId: a.appId, summary: `Revoked ${a.app.name} for ${a.employee.name}${r.note ? `. ${r.note}` : ''}` })
  return done(r.note ?? 'Revoked.')
}

/* ---------------------------------------------------------- integrations */

export async function testIntegration(_: FormState, form: FormData): Promise<FormState> {
  const me = await requirePermission('access.manage')
  const key = String(form.get('key'))
  try {
    const msg = await testConnection(key)
    await audit({ actor: actorOf(me), action: 'integration.tested', entityType: 'Integration', entityId: key, summary: `Tested ${key}: ${msg}` })
    return { ok: msg }
  } catch (e) { return fail(e) }
}

export async function refreshFx(): Promise<FormState> {
  const me = await requirePermission('access.manage')
  const r = await refreshRates()
  if ('error' in r) return { error: r.error }
  await recomputeOpenPayroll()
  await audit({ actor: actorOf(me), action: 'fx.refreshed', area: 'FINANCE', entityType: 'FxRate', entityId: 'all', summary: `Refreshed exchange rates (${r.updated} currencies)` })
  return done(`Updated ${r.updated} currencies.`)
}

export async function setAppProvider(_: FormState, form: FormData): Promise<FormState> {
  const me = await requirePermission('it.manage')
  const id = String(form.get('appId'))
  const provider = String(form.get('provider') || '')
  if (provider && !(provider in PROVIDERS)) return { error: 'Unknown system.' }
  const app = await db.softwareApp.update({ where: { id }, data: { provider: provider || null } })
  await audit({ actor: actorOf(me), action: 'app.provider_set', area: 'IT', entityType: 'SoftwareApp', entityId: id, summary: `${app.name} accounts ${provider ? `now managed through ${PROVIDERS[provider].info.name}` : 'managed by hand'}` })
  return done('Saved.')
}

/* ----------------------------------------------------------- permissions */

export async function updateUserAccess(_: FormState, form: FormData): Promise<FormState> {
  const me = await requirePermission('access.manage')
  const userId = String(form.get('userId'))
  const role = z.enum(['ADMIN', 'MANAGER', 'EMPLOYEE']).safeParse(form.get('role'))
  if (!role.success) return { error: 'Choose a role.' }
  const grants = form.getAll('grants').map(String).filter(isPermission) as Permission[]
  const disabled = form.get('disabled') === 'on'
  const u = await db.user.findUnique({ where: { id: userId } })
  if (!u) return { error: 'That login no longer exists.' }
  if (u.id === me.id && (role.data !== 'ADMIN' && !grants.includes('access.manage') || disabled)) return { error: 'You can’t remove your own access to this page.' }
  const before = permissionsOf(u)
  const after = permissionsOf({ role: role.data, grants })
  const added = [...after].filter((p) => !before.has(p))
  const reEnabled = u.disabled && !disabled
  const summary = `role ${label(role.data)}; extra permissions: ${grants.join(', ') || 'none'}${disabled ? '; login off' : ''}`
  // Taking access away (or turning a login off) happens at once. Giving more needs a second admin.
  let note = ''
  if (added.length || reEnabled) {
    if (u.id === me.id) return { error: 'You can’t give yourself more access. Ask another admin.' }
    const approvers = (await db.user.findMany({ where: { disabled: false, id: { notIn: [me.id, u.id] } }, select: { role: true, grants: true } })).filter((x) => has(x, 'access.manage'))
    if (approvers.length) {
      try {
        await emit({ type: 'user.access_change_requested', userId, role: role.data, grants, disabled, summary: `${summary}${added.length ? ` (adds ${added.join(', ')})` : ''}${reEnabled ? ' (login back on)' : ''}` }, actorOf(me))
      } catch (e) { return fail(e) }
      return done(`Sent for approval. Another admin has to approve before ${u.name} gets the new access.`)
    }
    // No other admin yet (e.g. adding the second one), so it can't wait for approval.
    note = ' (no other admin could approve)'
  }
  await db.user.update({ where: { id: userId }, data: { role: role.data, grants, disabled } })
  if (disabled) await db.session.deleteMany({ where: { userId } })
  await audit({ actor: actorOf(me), action: 'user.access_changed', area: 'IT', entityType: 'User', entityId: userId, summary: `${u.name}: role ${u.role} → ${role.data}; extra permissions: ${grants.join(', ') || 'none'}${disabled ? '; login turned off' : ''}${note}` })
  return done(`Saved ${u.name}’s access${note}.`)
}

export async function setSoloApproval(_: FormState, form: FormData): Promise<FormState> {
  const me = await requirePermission('access.manage')
  const on = form.get('on') === 'on'
  await setSetting('solo_approval', on ? 'true' : 'false', me.name)
  await audit({ actor: actorOf(me), action: 'setting.solo_approval', area: 'FINANCE', entityType: 'OrgSetting', entityId: 'solo_approval', summary: on ? 'Turned on small-team approvals: the requester may approve payments when no one else can' : 'Turned off small-team approvals' })
  return done(on ? 'Small-team approvals on.' : 'Small-team approvals off. Payments always need a second person.')
}
