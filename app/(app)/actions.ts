'use server'

import { revalidatePath } from 'next/cache'
import { redirect } from 'next/navigation'
import { z } from 'zod'
import { db } from '@/lib/db'
import { can, destroySession, requirePermission, requireRole, requireUser, hashPassword } from '@/lib/auth'
import { parseDateOnly, workingDays } from '@/lib/dates'
import { label } from '@/lib/format'
import { has } from '@/lib/permissions'
import { actorOf, audit } from '@/lib/audit'
import { emit, snapshot } from '@/lib/events'
import { bookPayroll, post, recomputeOpenPayroll } from '@/lib/ops'
import { payPayroll } from '@/lib/integrations'

export type FormState = { error?: string; ok?: string } | undefined

const dateStr = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Pick a date')
const fd = (f: FormData) => Object.fromEntries(f.entries())

export async function logout() {
  await destroySession()
  redirect('/login')
}

/* ---------------- people ---------------- */

const PersonInput = z.object({
  name: z.string().trim().min(2, 'Enter a full name'),
  email: z.string().trim().toLowerCase().email('Enter a valid email'),
  title: z.string().trim().min(2, 'Enter a job title'),
  department: z.string().trim().min(2),
  country: z.string().trim().min(2, 'Enter a country'),
  hireType: z.enum(['EOR', 'EMPLOYEE', 'CONTRACTOR']),
  status: z.enum(['INVITED', 'ONBOARDING', 'ACTIVE', 'OFFBOARDED']).default('INVITED'),
  startDate: dateStr,
  managerId: z.string().optional().transform((v) => v || null),
  salaryAmount: z.string().optional().transform((v) => (v ? v.replace(/,/g, '') : null))
    .refine((v) => v === null || /^\d+(\.\d{1,2})?$/.test(v), 'Salary must be a number'),
  salaryCurrency: z.string().trim().toUpperCase().optional().transform((v) => v || null)
    .refine((v) => v === null || /^[A-Z]{3}$/.test(v), 'Use a 3-letter currency code'),
  payoutRecipientId: z.string().trim().max(40).optional().transform((v) => v || null),
  createLogin: z.string().optional(),
  password: z.string().optional(),
})

export async function savePerson(id: string | null, _: FormState, form: FormData): Promise<FormState> {
  const me = await requirePermission('people.manage')
  const actor = actorOf(me)
  const p = PersonInput.safeParse(fd(form))
  if (!p.success) return { error: p.error.issues[0].message }
  const { createLogin, password, startDate, salaryAmount, salaryCurrency, payoutRecipientId, ...rest } = p.data
  if (id && rest.managerId === id) return { error: 'Someone can’t be their own manager.' }
  const seesPay = has(me, 'pay.manage')
  const data = { ...rest, startDate: parseDateOnly(startDate) }

  const clash = await db.employee.findFirst({ where: { email: data.email, ...(id ? { NOT: { id } } : {}) } })
  if (clash) return { error: 'Someone with that email is already in the directory.' }

  let savedId = id
  let query = ''
  if (id) {
    const before = await db.employee.findUnique({ where: { id } })
    if (!before) return { error: 'That person no longer exists.' }
    if (data.status === 'OFFBOARDED' && before.status !== 'OFFBOARDED') return { error: 'Use “Start offboarding” on their profile, so IT and payroll are told.' }
    await db.employee.update({ where: { id }, data })
    await audit({ actor, action: 'employee.updated', area: 'HR', entityType: 'Employee', entityId: id, summary: `Updated ${data.name}’s record` })
    await emit({ type: 'employee.role_changed', employeeId: id, from: snapshot(before), to: snapshot({ ...before, ...data }) }, actor)
    // Pay changes never apply directly: finance approves them first.
    const payChanged = Boolean(seesPay && salaryAmount && salaryCurrency &&
      (before.salaryAmount == null || Number(before.salaryAmount) !== Number(salaryAmount) || before.salaryCurrency !== salaryCurrency))
    const recipientChanged = seesPay && payoutRecipientId !== null && payoutRecipientId !== before.payoutRecipientId
    if (payChanged || recipientChanged) {
      try {
        await emit({
          type: 'employee.pay_change_requested', employeeId: id,
          ...(payChanged ? { amount: Number(salaryAmount), currency: salaryCurrency! } : {}),
          ...(recipientChanged ? { recipientId: payoutRecipientId! } : {}),
        }, actor)
        query = '?pay=pending'
      } catch (e) {
        return { error: e instanceof Error ? e.message : 'Couldn’t request the pay change.' }
      }
    }
  } else {
    const e = await db.employee.create({ data: { ...data, ...(seesPay ? { salaryAmount, salaryCurrency, payoutRecipientId } : {}) } })
    savedId = e.id
    await emit({ type: 'employee.hired', employeeId: e.id }, actor)
    if (createLogin && has(me, 'access.manage')) {
      if (!password || password.length < 10) return { error: 'Person added, but the login needs a password of at least 10 characters. Edit them to try again.' }
      await db.user.create({ data: { email: e.email, name: e.name, role: 'EMPLOYEE', passwordHash: await hashPassword(password), employeeId: e.id } })
      await audit({ actor, action: 'user.created', entityType: 'User', entityId: e.id, summary: `Created a login for ${e.name}` })
    }
  }
  revalidatePath('/', 'layout')
  redirect(`/people/${savedId}${query}`)
}

/* ---------------- time off ---------------- */

const LeaveInput = z.object({
  employeeId: z.string().min(1),
  kind: z.enum(['VACATION', 'SICK', 'PERSONAL', 'PARENTAL']),
  startDate: dateStr,
  endDate: dateStr,
  note: z.string().trim().max(500).optional(),
})

export async function requestLeave(_: FormState, form: FormData): Promise<FormState> {
  const me = await requireUser()
  const p = LeaveInput.safeParse({ ...fd(form), employeeId: form.get('employeeId') || me.employeeId || '' })
  if (!p.success) return { error: p.error.issues[0].message }
  if (!can(me, 'MANAGER') && p.data.employeeId !== me.employeeId) return { error: 'You can only request time off for yourself.' }
  const start = parseDateOnly(p.data.startDate)
  const end = parseDateOnly(p.data.endDate)
  if (end < start) return { error: 'The end date is before the start date.' }
  const days = workingDays(start, end)
  if (days === 0) return { error: 'Those dates only cover a weekend.' }
  const overlap = await db.leaveRequest.findFirst({
    where: { employeeId: p.data.employeeId, status: { not: 'REJECTED' }, startDate: { lte: end }, endDate: { gte: start } },
  })
  if (overlap) return { error: 'That overlaps time off that’s already booked or pending.' }
  const r = await db.leaveRequest.create({ data: { ...p.data, startDate: start, endDate: end, days, note: p.data.note || null } })
  await audit({ actor: actorOf(me), action: 'leave.requested', area: 'HR', entityType: 'LeaveRequest', entityId: r.id, summary: `${label(p.data.kind)} request, ${days} working day${days === 1 ? '' : 's'}` })
  revalidatePath('/', 'layout')
  return { ok: `Request sent for ${days} working day${days === 1 ? '' : 's'}.` }
}

export async function decideLeave(form: FormData) {
  const me = await requireRole('MANAGER')
  const id = String(form.get('id'))
  const status = form.get('status') === 'APPROVED' ? 'APPROVED' : 'REJECTED'
  const req = await db.leaveRequest.findUnique({ where: { id }, include: { employee: true } })
  if (!req || req.status !== 'PENDING') return
  if (!can(me, 'ADMIN') && req.employee.managerId !== me.employeeId) return
  await db.leaveRequest.update({ where: { id }, data: { status, decidedBy: me.name, decidedAt: new Date() } })
  await audit({ actor: actorOf(me), action: `leave.${status.toLowerCase()}`, area: 'HR', entityType: 'LeaveRequest', entityId: id, summary: `${status === 'APPROVED' ? 'Approved' : 'Declined'} ${req.employee.name}’s ${label(req.kind).toLowerCase()}` })
  revalidatePath('/', 'layout')
}

/* ---------------- payroll & finance ---------------- */

export async function approvePayroll(form: FormData) {
  const me = await requirePermission('finance.pay')
  const id = String(form.get('id'))
  await recomputeOpenPayroll()
  const r = await db.payrollCycle.updateMany({ where: { id, status: 'OPEN' }, data: { status: 'APPROVED', approvedBy: me.name, approvedById: me.id, approvedAt: new Date() } })
  if (r.count) await audit({ actor: actorOf(me), action: 'payroll.approved', area: 'FINANCE', entityType: 'PayrollCycle', entityId: id, summary: 'Approved payroll cycle' })
  revalidatePath('/', 'layout')
}

export async function markPayrollPaid(_: FormState, form: FormData): Promise<FormState> {
  const me = await requirePermission('finance.pay')
  const id = String(form.get('id'))
  const c = await db.payrollCycle.findUnique({ where: { id } })
  if (!c || c.status !== 'APPROVED') return { error: 'That cycle isn’t approved.' }
  // Four eyes: whoever approved payroll doesn't also release it, if anyone else can.
  if (c.approvedById === me.id) {
    const others = (await db.user.findMany({ where: { disabled: false, NOT: { id: me.id } }, select: { role: true, grants: true } })).filter((u) => has(u, 'finance.pay'))
    if (others.length) return { error: 'You approved this payroll, so someone else has to release it.' }
  }
  let payout
  try { payout = await payPayroll(c) } catch (e) { return { error: e instanceof Error ? e.message : 'Payments failed.' } }
  if (payout.failed?.length) {
    await audit({ actor: actorOf(me), action: 'payroll.payout_failed', area: 'FINANCE', entityType: 'PayrollCycle', entityId: id, summary: `Payroll ${c.period}: ${payout.note}` })
    revalidatePath('/', 'layout')
    return { error: `${payout.note}. Fix these and release again; payments already sent won’t repeat.` }
  }
  const r = await db.payrollCycle.updateMany({ where: { id, status: 'APPROVED' }, data: { status: 'PAID' } })
  if (r.count) await bookPayroll(id, actorOf(me))
  await audit({ actor: actorOf(me), action: 'payroll.released', area: 'FINANCE', entityType: 'PayrollCycle', entityId: id, summary: `Payroll ${c.period} released. ${payout.note}` })
  revalidatePath('/', 'layout')
  return { ok: `Released. ${payout.note}.` }
}

export async function markInvoicePaid(form: FormData) {
  const me = await requirePermission('finance.pay')
  const id = String(form.get('id'))
  const r = await db.invoice.updateMany({ where: { id, status: 'DUE' }, data: { status: 'PAID', paidAt: new Date() } })
  if (r.count) {
    const inv = await db.invoice.findUniqueOrThrow({ where: { id } })
    await post({ debit: 'EOR and contractor services', credit: 'Cash', amountUsd: Number(inv.amountUsd), memo: `Invoice ${inv.number}`, sourceType: 'Invoice', sourceId: id })
    await audit({ actor: actorOf(me), action: 'invoice.paid', area: 'FINANCE', entityType: 'Invoice', entityId: id, summary: `Paid invoice ${inv.number}` })
  }
  revalidatePath('/', 'layout')
}

/* ---------------- tasks & banner ---------------- */

export async function toggleTask(form: FormData) {
  await requireRole('MANAGER')
  const id = String(form.get('id'))
  const t = await db.task.findUnique({ where: { id } })
  if (t) await db.task.update({ where: { id }, data: { done: !t.done } })
  revalidatePath('/')
}

export async function dismissAnnouncement(form: FormData) {
  await requireRole('ADMIN')
  await db.announcement.update({ where: { id: String(form.get('id')) }, data: { active: false } })
  revalidatePath('/')
}

/* ---------------- documents ---------------- */

const MAX_BYTES = 5 * 1024 * 1024
const KINDS = ['CONTRACT', 'POLICY', 'PAYSLIP', 'TAX', 'OTHER'] as const

export async function uploadDocument(_: FormState, form: FormData): Promise<FormState> {
  const me = await requireRole('MANAGER')
  const file = form.get('file')
  if (!(file instanceof File) || file.size === 0) return { error: 'Choose a file to upload.' }
  if (file.size > MAX_BYTES) return { error: 'Files can be up to 5 MB.' }
  const kind = KINDS.find((k) => k === form.get('kind')) ?? 'OTHER'
  const employeeId = String(form.get('employeeId') || '') || null
  const doc = await db.document.create({
    data: {
      name: file.name.slice(0, 200), kind, mimeType: file.type || 'application/octet-stream', size: file.size,
      data: Buffer.from(await file.arrayBuffer()), employeeId, uploadedBy: me.name,
    },
  })
  await audit({ actor: actorOf(me), action: 'document.uploaded', area: 'HR', entityType: 'Document', entityId: doc.id, summary: `Uploaded ${doc.name}` })
  revalidatePath('/documents')
  return { ok: `${file.name} uploaded.` }
}
