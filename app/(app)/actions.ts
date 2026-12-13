'use server'

import { revalidatePath } from 'next/cache'
import { redirect } from 'next/navigation'
import { z } from 'zod'
import { db } from '@/lib/db'
import { can, destroySession, requireRole, requireUser, hashPassword } from '@/lib/auth'
import { parseDateOnly, workingDays } from '@/lib/dates'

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
  createLogin: z.string().optional(),
  password: z.string().optional(),
})

export async function savePerson(id: string | null, _: FormState, form: FormData): Promise<FormState> {
  const me = await requireRole('MANAGER')
  const p = PersonInput.safeParse(fd(form))
  if (!p.success) return { error: p.error.issues[0].message }
  const { createLogin, password, startDate, salaryAmount, salaryCurrency, ...rest } = p.data
  if (id && rest.managerId === id) return { error: 'Someone can’t be their own manager.' }
  // Only admins see or change pay.
  const data = { ...rest, startDate: parseDateOnly(startDate), ...(can(me, 'ADMIN') ? { salaryAmount, salaryCurrency } : {}) }

  const clash = await db.employee.findFirst({ where: { email: data.email, ...(id ? { NOT: { id } } : {}) } })
  if (clash) return { error: 'Someone with that email is already in the directory.' }

  let savedId = id
  if (id) {
    await db.employee.update({ where: { id }, data })
  } else {
    const e = await db.employee.create({ data })
    savedId = e.id
    if (createLogin && can(me, 'ADMIN')) {
      if (!password || password.length < 10) return { error: 'Person added, but the login needs a password of at least 10 characters. Edit them to try again.' }
      await db.user.create({ data: { email: e.email, name: e.name, role: 'EMPLOYEE', passwordHash: await hashPassword(password), employeeId: e.id } })
    }
  }
  revalidatePath('/', 'layout')
  redirect(`/people/${savedId}`)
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
  await db.leaveRequest.create({ data: { ...p.data, startDate: start, endDate: end, days, note: p.data.note || null } })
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
  revalidatePath('/', 'layout')
}

/* ---------------- payroll & finance ---------------- */

export async function approvePayroll(form: FormData) {
  const me = await requireRole('ADMIN')
  const id = String(form.get('id'))
  await db.payrollCycle.updateMany({ where: { id, status: 'OPEN' }, data: { status: 'APPROVED', approvedBy: me.name, approvedAt: new Date() } })
  revalidatePath('/', 'layout')
}

export async function markPayrollPaid(form: FormData) {
  await requireRole('ADMIN')
  await db.payrollCycle.updateMany({ where: { id: String(form.get('id')), status: 'APPROVED' }, data: { status: 'PAID' } })
  revalidatePath('/', 'layout')
}

export async function markInvoicePaid(form: FormData) {
  await requireRole('ADMIN')
  await db.invoice.updateMany({ where: { id: String(form.get('id')), status: 'DUE' }, data: { status: 'PAID', paidAt: new Date() } })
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
  await db.document.create({
    data: {
      name: file.name.slice(0, 200), kind, mimeType: file.type || 'application/octet-stream', size: file.size,
      data: Buffer.from(await file.arrayBuffer()), employeeId, uploadedBy: me.name,
    },
  })
  revalidatePath('/documents')
  return { ok: `${file.name} uploaded.` }
}
