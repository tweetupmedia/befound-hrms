import 'server-only'
import { z } from 'zod'
import type { Prisma, Role } from '@prisma/client'
import { db } from '@/lib/db'
import { can, type SessionUser } from '@/lib/auth'
import { actorOf } from '@/lib/audit'
import { emit, snapshot } from '@/lib/events'
import { bookPayroll, recomputeOpenPayroll } from '@/lib/ops'
import { has } from '@/lib/permissions'
import { EXPENSE_CATEGORIES, expensePolicy, toUsd } from '@/lib/money'
import { inboxFor } from '@/lib/workflow/engine'
import { DEFINITIONS } from '@/lib/workflow/definitions'
import { fmtDate, parseDateOnly, toDateOnly, workingDays } from '@/lib/dates'
import { label, money, usd } from '@/lib/format'
import { ToolError, type AgentTool } from './types'

 
const tool = <S extends z.ZodObject<any>>(t: AgentTool<S>) => t as unknown as AgentTool

/*
 * Everything the HR director assistant can read or change. Each tool names the
 * lowest role that may use it; the runner hides tools above the user's role and
 * re-checks before running. Tools that change data (`mutates: true`) only run
 * after the person approves the summary that `prepare` returns.
 */

const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).describe('Date as YYYY-MM-DD')
const HIRE = z.enum(['EOR', 'EMPLOYEE', 'CONTRACTOR'])
const STATUS = z.enum(['INVITED', 'ONBOARDING', 'ACTIVE', 'OFFBOARDED'])
const LEAVE = z.enum(['VACATION', 'SICK', 'PERSONAL', 'PARENTAL'])
const DOC = z.enum(['CONTRACT', 'POLICY', 'PAYSLIP', 'TAX', 'OTHER'])
const id = (what: string) => z.string().min(1).describe(`The ${what} id, from an earlier lookup`)

function day(s: string): Date {
  try { return parseDateOnly(s) } catch { throw new ToolError(`${s} is not a real date.`) }
}
const iso = (d: Date | null | undefined) => (d ? toDateOnly(d) : null)
const salaryOk = (me: SessionUser, i: { salaryAmount?: number | null; salaryCurrency?: string | null }) => {
  if ((i.salaryAmount != null || i.salaryCurrency != null) && !has(me, 'pay.manage')) throw new ToolError('Only people with pay permission can see or change pay.')
}
const seesPrivate = (me: SessionUser, employeeId: string) => can(me, 'MANAGER') || me.employeeId === employeeId

function leaveScope(me: SessionUser): Prisma.LeaveRequestWhereInput {
  if (can(me, 'ADMIN')) return {}
  if (can(me, 'MANAGER')) return { OR: [{ employee: { managerId: me.employeeId ?? '-' } }, { employeeId: me.employeeId ?? '-' }] }
  return { employeeId: me.employeeId ?? '-' }
}
function docScope(me: SessionUser): Prisma.DocumentWhereInput {
  return can(me, 'MANAGER') ? {} : { OR: [{ employeeId: null }, { employeeId: me.employeeId ?? '-' }] }
}
async function person(idv: string) {
  const p = await db.employee.findUnique({ where: { id: idv } })
  if (!p) throw new ToolError(`No one in the directory has id ${idv}. Look them up with search_people first.`)
  return p
}
const addDays = (d: Date, n: number) => new Date(d.getTime() + n * 86_400_000)

/* ------------------------------------------------------------------ reads */

const searchPeople = tool({
  name: 'search_people',
  label: 'Searched the directory',
  description: 'Search the employee directory by name, email, title, department or country. Returns ids you need for other tools. Leave every filter empty to list everyone.',
  min: 'EMPLOYEE',
  input: z.object({
    query: z.string().optional().describe('Free text matched against name, email, title, department and country'),
    department: z.string().optional(),
    status: STATUS.optional(),
  }),
  async run({ query, department, status }) {
    const q = query?.trim()
    const rows = await db.employee.findMany({
      where: {
        ...(status ? { status } : {}),
        ...(department ? { department: { equals: department, mode: 'insensitive' } } : {}),
        ...(q ? { OR: (['name', 'email', 'title', 'department', 'country'] as const).map((f) => ({ [f]: { contains: q, mode: 'insensitive' as const } })) } : {}),
      },
      include: { manager: { select: { name: true } } },
      orderBy: { name: 'asc' },
      take: 100,
    })
    return rows.map((p) => ({
      id: p.id, name: p.name, email: p.email, title: p.title, department: p.department, country: p.country,
      hireType: p.hireType, status: p.status, startDate: iso(p.startDate), manager: p.manager?.name ?? null,
    }))
  },
})

const getPerson = tool({
  name: 'get_person',
  label: 'Opened a profile',
  description: 'Full profile for one person: details, manager, direct reports, and (for managers, admins or the person themselves) recent time off and documents. Pay is included for admins only.',
  min: 'EMPLOYEE',
  input: z.object({ id: id('employee') }),
  async run({ id: pid }, { me }) {
    const p = await db.employee.findUnique({
      where: { id: pid },
      include: {
        manager: { select: { id: true, name: true } }, reports: { select: { id: true, name: true, title: true } },
        user: { select: { email: true, role: true } },
        leave: { orderBy: { startDate: 'desc' }, take: 10 },
        documents: { select: { id: true, name: true, kind: true, createdAt: true }, orderBy: { createdAt: 'desc' } },
      },
    })
    if (!p) throw new ToolError(`No one has id ${pid}.`)
    const priv = seesPrivate(me, p.id)
    return {
      id: p.id, name: p.name, email: p.email, title: p.title, department: p.department, country: p.country,
      hireType: p.hireType, status: p.status, startDate: iso(p.startDate),
      manager: p.manager, directReports: p.reports,
      hasLogin: priv ? Boolean(p.user) : undefined, loginRole: priv ? p.user?.role : undefined,
      salary: can(me, 'ADMIN') ? money(p.salaryAmount, p.salaryCurrency) : undefined,
      timeOff: priv ? p.leave.map((l) => ({ id: l.id, kind: l.kind, start: iso(l.startDate), end: iso(l.endDate), days: l.days, status: l.status })) : undefined,
      documents: priv ? p.documents.map((d) => ({ id: d.id, name: d.name, kind: d.kind, added: iso(d.createdAt) })) : undefined,
    }
  },
})

const listTimeOff = tool({
  name: 'list_time_off',
  label: 'Checked time off',
  description: 'List time-off requests the user is allowed to see (everyone for admins, their team and themselves for managers, their own for employees). Each request has an id for decide_time_off.',
  min: 'EMPLOYEE',
  input: z.object({ status: z.enum(['PENDING', 'APPROVED', 'REJECTED']).optional(), employeeId: z.string().optional() }),
  async run({ status, employeeId }, { me }) {
    const rows = await db.leaveRequest.findMany({
      where: { AND: [leaveScope(me), status ? { status } : {}, employeeId ? { employeeId } : {}] },
      include: { employee: { select: { name: true, managerId: true } } },
      orderBy: [{ status: 'asc' }, { startDate: 'desc' }],
      take: 100,
    })
    return rows.map((l) => ({
      id: l.id, person: l.employee.name, employeeId: l.employeeId, kind: l.kind, start: iso(l.startDate), end: iso(l.endDate),
      workingDays: l.days, note: l.note, status: l.status, decidedBy: l.decidedBy,
      youCanDecide: l.status === 'PENDING' && (can(me, 'ADMIN') || (can(me, 'MANAGER') && l.employee.managerId === me.employeeId)),
    }))
  },
})

const listDocuments = tool({
  name: 'list_documents',
  label: 'Looked through documents',
  description: 'List documents the user may see: company-wide documents (policies, handbooks) and personal ones (contracts, payslips) where allowed.',
  min: 'EMPLOYEE',
  input: z.object({ employeeId: z.string().optional().describe('Only this person’s documents'), kind: DOC.optional(), companyWideOnly: z.boolean().optional() }),
  async run({ employeeId, kind, companyWideOnly }, { me }) {
    const docs = await db.document.findMany({
      where: { AND: [docScope(me), kind ? { kind } : {}, employeeId ? { employeeId } : {}, companyWideOnly ? { employeeId: null } : {}] },
      select: { id: true, name: true, kind: true, mimeType: true, size: true, createdAt: true, employee: { select: { name: true } } },
      orderBy: { createdAt: 'desc' }, take: 100,
    })
    return docs.map((d) => ({ id: d.id, name: d.name, kind: d.kind, type: d.mimeType, bytes: d.size, belongsTo: d.employee?.name ?? 'Company-wide', added: iso(d.createdAt) }))
  },
})

const readDocument = tool({
  name: 'read_document',
  label: 'Read a document',
  description: 'Read the text of a document (policies, handbooks, letters) to answer questions from it. Only plain-text, Markdown, CSV and JSON files can be read; for anything else you get the file details only.',
  min: 'EMPLOYEE',
  input: z.object({ id: id('document') }),
  async run({ id: did }, { me }) {
    const d = await db.document.findFirst({ where: { AND: [{ id: did }, docScope(me)] } })
    if (!d) throw new ToolError('That document doesn’t exist or the user can’t see it.')
    const textual = /^text\/|^application\/(json|csv)/.test(d.mimeType) || /\.(md|txt|csv)$/i.test(d.name)
    const meta = { id: d.id, name: d.name, kind: d.kind, type: d.mimeType, downloadUrl: `/api/documents/${d.id}` }
    if (!textual) return { ...meta, note: 'This file type can’t be read here. Point the user to the download link.' }
    const text = Buffer.from(d.data).toString('utf8')
    return { ...meta, text: text.slice(0, 60_000), truncated: text.length > 60_000 }
  },
})

const workforceSummary = tool({
  name: 'workforce_summary',
  label: 'Pulled workforce numbers',
  description: 'Headcount by status, department, country and hire type, people starting in the next 60 days, and pending approvals. Use it for overviews and planning questions.',
  min: 'MANAGER',
  input: z.object({}),
  async run(_, { me }) {
    const people = await db.employee.findMany({ select: { id: true, name: true, department: true, country: true, hireType: true, status: true, startDate: true } })
    const tally = (key: 'department' | 'country' | 'hireType' | 'status', rows = people) =>
      rows.reduce<Record<string, number>>((a, p) => ({ ...a, [p[key]]: (a[p[key]] ?? 0) + 1 }), {})
    const current = people.filter((p) => p.status !== 'OFFBOARDED')
    const soon = addDays(new Date(), 60)
    const [pendingLeave, openTasks] = await Promise.all([
      db.leaveRequest.count({ where: { AND: [leaveScope(me), { status: 'PENDING' }] } }),
      db.task.count({ where: { done: false } }),
    ])
    return {
      total: people.length, current: current.length, byStatus: tally('status'),
      byDepartment: tally('department', current), byCountry: tally('country', current), byHireType: tally('hireType', current),
      startingSoon: current.filter((p) => p.startDate >= new Date(Date.now() - 86_400_000) && p.startDate <= soon && p.status !== 'ACTIVE')
        .map((p) => ({ id: p.id, name: p.name, startDate: iso(p.startDate), status: p.status })),
      pendingTimeOffYouCanSee: pendingLeave, openTasks,
    }
  },
})

const listPayroll = tool({
  name: 'list_payroll_cycles',
  label: 'Checked payroll',
  description: 'Payroll cycles, newest first, with status (OPEN, then APPROVED, then PAID), cut-off and pay dates, headcount and total.',
  min: 'ADMIN',
  input: z.object({}),
  async run() {
    const rows = await db.payrollCycle.findMany({ orderBy: { period: 'desc' }, take: 24 })
    return rows.map((c) => ({ id: c.id, period: c.period, status: c.status, cutoff: iso(c.cutoffDate), payDate: iso(c.payDate), headcount: c.headcount, total: usd(c.totalUsd), approvedBy: c.approvedBy }))
  },
})

const listInvoices = tool({
  name: 'list_invoices',
  label: 'Checked invoices',
  description: 'Invoices with amount, due date and whether they are paid or overdue.',
  min: 'ADMIN',
  input: z.object({ status: z.enum(['DUE', 'PAID']).optional() }),
  async run({ status }) {
    const today = new Date()
    const rows = await db.invoice.findMany({ where: status ? { status } : {}, orderBy: { dueDate: 'asc' }, take: 100 })
    return rows.map((i) => ({ id: i.id, number: i.number, description: i.description, amount: usd(i.amountUsd), due: iso(i.dueDate), status: i.status === 'DUE' && i.dueDate < today ? 'OVERDUE' : i.status }))
  },
})

const listTasks = tool({
  name: 'list_tasks',
  label: 'Checked the task list',
  description: 'HR tasks on the home page (onboarding and offboarding steps, reminders).',
  min: 'MANAGER',
  input: z.object({ includeDone: z.boolean().optional() }),
  async run({ includeDone }) {
    const rows = await db.task.findMany({ where: includeDone ? {} : { done: false }, orderBy: [{ done: 'asc' }, { dueDate: 'asc' }], take: 100 })
    return rows.map((t) => ({ id: t.id, title: t.title, detail: t.detail, due: iso(t.dueDate), done: t.done, link: t.href }))
  },
})

/* ---------------------------------------------------------------- changes */

const onboardInput = z.object({
  name: z.string().min(2), email: z.string().email(), title: z.string().min(2), department: z.string().min(2), country: z.string().min(2),
  hireType: HIRE, startDate: date, managerId: z.string().optional(),
  salaryAmount: z.number().positive().optional().describe('Monthly pay. Admins only.'),
  salaryCurrency: z.string().regex(/^[A-Z]{3}$/).optional().describe('3-letter currency code. Admins only.'),
})

const onboardPerson = tool({
  name: 'onboard_person',
  label: 'Onboard a new hire',
  description: 'Add a new hire to the directory. This starts the onboarding workflow automatically: HR gets contract and first-week tasks, finance approves their pay for payroll, IT creates their standard app accounts and reserves a laptop. Ask for anything required you don’t know; never guess an email.',
  min: 'MANAGER', mutates: true,
  input: onboardInput,
  async prepare(i, { me }) {
    salaryOk(me, i)
    day(i.startDate)
    if (await db.employee.findUnique({ where: { email: i.email.toLowerCase() } })) throw new ToolError('Someone with that email is already in the directory.')
    const mgr = i.managerId ? (await person(i.managerId)).name : 'no manager'
    const pay = i.salaryAmount ? `, ${i.salaryCurrency ?? ''} ${i.salaryAmount.toLocaleString('en-US')}/month` : ''
    return `Add ${i.name} (${i.email}) as ${i.title}, ${i.department}, ${i.country}, ${label(i.hireType)}, starting ${fmtDate(day(i.startDate))}, reporting to ${mgr}${pay}, and start onboarding (HR, payroll and IT steps).`
  },
  async run(i, { me }) {
    salaryOk(me, i)
    const start = day(i.startDate)
    const e = await db.employee.create({
      data: {
        name: i.name.trim(), email: i.email.trim().toLowerCase(), title: i.title, department: i.department, country: i.country,
        hireType: i.hireType, status: 'ONBOARDING', startDate: start, managerId: i.managerId ?? null,
        ...(has(me, 'pay.manage') && i.salaryAmount ? { salaryAmount: i.salaryAmount, salaryCurrency: i.salaryCurrency ?? null } : {}),
      },
    })
    const run = await emit({ type: 'employee.hired', employeeId: e.id }, actorOf(me))
    return { employeeId: e.id, profile: `/people/${e.id}`, onboardingWorkflow: run ? `/workflows/${run.id}` : null }
  },
})

const updateInput = z.object({
  id: id('employee'),
  title: z.string().min(2).optional(), department: z.string().min(2).optional(), country: z.string().min(2).optional(),
  hireType: HIRE.optional(), status: z.enum(['INVITED', 'ONBOARDING', 'ACTIVE']).optional().describe('Use offboard_person to offboard someone'),
  startDate: date.optional(), managerId: z.string().nullable().optional().describe('New manager id, or null for no manager'),
  email: z.string().email().optional(), name: z.string().min(2).optional(),
  salaryAmount: z.number().positive().optional().describe('Monthly pay. Admins only.'),
  salaryCurrency: z.string().regex(/^[A-Z]{3}$/).optional(),
})

const updatePerson = tool({
  name: 'update_person',
  label: 'Update a profile',
  description: 'Change someone’s directory details: name, email, title, department, country, hire type, status (e.g. ONBOARDING to ACTIVE once they start), start date, manager, or pay. Pay changes are not applied directly: they go to a finance approver first. A department change also updates their app access through IT. Only send the fields that change.',
  min: 'MANAGER', mutates: true,
  input: updateInput,
  async prepare(i, { me }) {
    salaryOk(me, i)
    const p = await person(i.id)
    if (i.managerId === p.id) throw new ToolError('Someone can’t be their own manager.')
    const changes: string[] = []
    const show = (k: string, from: unknown, to: unknown) => changes.push(`${k}: ${from ?? '—'} → ${to ?? '—'}`)
    if (i.name) show('name', p.name, i.name)
    if (i.email) show('email', p.email, i.email)
    if (i.title) show('title', p.title, i.title)
    if (i.department) show('department', p.department, i.department)
    if (i.country) show('country', p.country, i.country)
    if (i.hireType) show('hire type', label(p.hireType), label(i.hireType))
    if (i.status) show('status', label(p.status), label(i.status))
    if (i.startDate) show('start date', fmtDate(p.startDate), fmtDate(day(i.startDate)))
    if (i.managerId !== undefined) {
      const [from, to] = await Promise.all([p.managerId ? person(p.managerId) : null, i.managerId ? person(i.managerId) : null])
      show('manager', from?.name, to?.name)
    }
    if (i.salaryAmount) show('pay (sent to finance for approval)', money(p.salaryAmount, p.salaryCurrency), `${i.salaryCurrency ?? p.salaryCurrency ?? ''} ${i.salaryAmount.toLocaleString('en-US')}`)
    if (!changes.length) throw new ToolError('Nothing to change.')
    return `Update ${p.name}: ${changes.join('; ')}.`
  },
  async run({ id: pid, startDate, email, salaryAmount, salaryCurrency, ...rest }, { me }) {
    salaryOk(me, { salaryAmount, salaryCurrency })
    if (email) {
      const clash = await db.employee.findFirst({ where: { email: email.toLowerCase(), NOT: { id: pid } } })
      if (clash) throw new ToolError('Someone else already has that email.')
    }
    const before = await person(pid)
    const after = await db.employee.update({
      where: { id: pid },
      data: { ...rest, ...(email ? { email: email.toLowerCase() } : {}), ...(startDate ? { startDate: day(startDate) } : {}) },
    })
    const actor = actorOf(me)
    await emit({ type: 'employee.role_changed', employeeId: pid, from: snapshot(before), to: snapshot(after) }, actor)
    let payChange: string | null = null
    if (salaryAmount) {
      const currency = salaryCurrency ?? before.salaryCurrency
      if (!currency) throw new ToolError('Say which currency the pay is in.')
      try {
        const run = await emit({ type: 'employee.pay_change_requested', employeeId: pid, amount: salaryAmount, currency }, actor)
        payChange = run ? `waiting for finance approval: /workflows/${run.id}` : null
      } catch (e) { throw new ToolError(e instanceof Error ? e.message : 'Couldn’t request the pay change.') }
    }
    return { updated: true, profile: `/people/${pid}`, payChange }
  },
})

const offboardInput = z.object({
  id: id('employee'), lastDay: date, reason: z.string().max(300).optional(),
  newManagerId: z.string().optional().describe('Who their direct reports should move to, if they have any'),
})

const offboardPerson = tool({
  name: 'offboard_person',
  label: 'Offboard someone',
  description: 'Start offboarding someone. This runs the offboarding workflow: their direct reports move to the new manager, finance approves final pay, HR holds the exit conversation, and on the last day IT revokes their app accounts and Befound login, asks for equipment back, and they are marked offboarded and removed from payroll. Confirm the last day and reason with the user first if they didn’t say.',
  min: 'ADMIN', mutates: true,
  input: offboardInput,
  async prepare(i, { me }) {
    if (!has(me, 'people.offboard')) throw new ToolError('Only people with offboarding permission can do this.')
    const p = await db.employee.findUnique({ where: { id: i.id }, include: { reports: { select: { name: true } } } })
    if (!p) throw new ToolError(`No one has id ${i.id}.`)
    if (p.status === 'OFFBOARDED') throw new ToolError(`${p.name} is already offboarded.`)
    if (p.reports.length && !i.newManagerId) throw new ToolError(`${p.name} manages ${p.reports.map((r) => r.name).join(', ')}. Ask who they should report to and pass newManagerId.`)
    const mgr = i.newManagerId ? await person(i.newManagerId) : null
    return [
      `Start offboarding ${p.name} (${p.title}), last day ${fmtDate(day(i.lastDay))}${i.reason ? `, reason: ${i.reason}` : ''}.`,
      mgr ? `Move ${p.reports.length} direct report${p.reports.length === 1 ? '' : 's'} to ${mgr.name}.` : '',
      'Finance approves final pay; IT removes access and collects equipment on the last day.',
    ].filter(Boolean).join(' ')
  },
  async run(i, { me }) {
    if (!has(me, 'people.offboard')) throw new ToolError('Only people with offboarding permission can do this.')
    day(i.lastDay)
    try {
      const run = await emit({ type: 'employee.leaving', employeeId: i.id, lastDay: i.lastDay, reason: i.reason, newManagerId: i.newManagerId ?? null }, actorOf(me))
      return { offboardingWorkflow: run ? `/workflows/${run.id}` : null }
    } catch (e) { throw new ToolError(e instanceof Error ? e.message : 'Couldn’t start offboarding.') }
  },
})

const leaveInput = z.object({
  employeeId: z.string().optional().describe('Who the time off is for. Leave empty for the user themselves.'),
  kind: LEAVE, startDate: date, endDate: date, note: z.string().max(500).optional(),
})

async function checkLeave(i: z.infer<typeof leaveInput>, me: SessionUser) {
  const employeeId = i.employeeId || me.employeeId
  if (!employeeId) throw new ToolError('The user has no employee profile, so say who the time off is for.')
  if (!can(me, 'MANAGER') && employeeId !== me.employeeId) throw new ToolError('Employees can only request time off for themselves.')
  const p = await person(employeeId)
  const start = day(i.startDate), end = day(i.endDate)
  if (end < start) throw new ToolError('The end date is before the start date.')
  const days = workingDays(start, end)
  if (!days) throw new ToolError('Those dates only cover a weekend.')
  const overlap = await db.leaveRequest.findFirst({ where: { employeeId, status: { not: 'REJECTED' }, startDate: { lte: end }, endDate: { gte: start } } })
  if (overlap) throw new ToolError('That overlaps time off that is already booked or pending.')
  return { p, start, end, days }
}

const requestTimeOff = tool({
  name: 'request_time_off',
  label: 'Request time off',
  description: 'Create a time-off request (counted in working days, Monday to Friday). Employees can request for themselves; managers and admins for anyone. It goes to the person’s manager for approval.',
  min: 'EMPLOYEE', mutates: true,
  input: leaveInput,
  async prepare(i, { me }) {
    const { p, start, end, days } = await checkLeave(i, me)
    return `Request ${label(i.kind).toLowerCase()} for ${p.id === me.employeeId ? 'you' : p.name}: ${fmtDate(start)} to ${fmtDate(end)} (${days} working day${days === 1 ? '' : 's'})${i.note ? `, note: “${i.note}”` : ''}.`
  },
  async run(i, { me }) {
    const { p, start, end, days } = await checkLeave(i, me)
    const r = await db.leaveRequest.create({ data: { employeeId: p.id, kind: i.kind, startDate: start, endDate: end, days, note: i.note || null } })
    return { requestId: r.id, workingDays: days, status: 'PENDING' }
  },
})

const decideInput = z.object({ id: id('time-off request'), decision: z.enum(['APPROVED', 'REJECTED']) })
async function checkDecision(i: z.infer<typeof decideInput>, me: SessionUser) {
  const r = await db.leaveRequest.findUnique({ where: { id: i.id }, include: { employee: true } })
  if (!r) throw new ToolError('No time-off request has that id.')
  if (r.status !== 'PENDING') throw new ToolError(`That request is already ${label(r.status).toLowerCase()}.`)
  if (!can(me, 'ADMIN') && r.employee.managerId !== me.employeeId) throw new ToolError('Only their manager or an admin can decide this request.')
  return r
}
const decideTimeOff = tool({
  name: 'decide_time_off',
  label: 'Decide on time off',
  description: 'Approve or decline a pending time-off request. Admins can decide any request; managers only their direct reports’.',
  min: 'MANAGER', mutates: true,
  input: decideInput,
  async prepare(i, { me }) {
    const r = await checkDecision(i, me)
    return `${i.decision === 'APPROVED' ? 'Approve' : 'Decline'} ${r.employee.name}’s ${label(r.kind).toLowerCase()}, ${fmtDate(r.startDate)} to ${fmtDate(r.endDate)} (${r.days} working day${r.days === 1 ? '' : 's'}).`
  },
  async run(i, { me }) {
    await checkDecision(i, me)
    await db.leaveRequest.update({ where: { id: i.id }, data: { status: i.decision, decidedBy: me.name, decidedAt: new Date() } })
    return { status: i.decision }
  },
})

const cycleInput = z.object({
  period: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/).describe('Pay month as YYYY-MM'),
  cutoffDate: date, payDate: date,
  totalUsd: z.number().nonnegative().describe('Expected total cost in USD. Work it out with the user if unsure.'),
})
const createPayrollCycle = tool({
  name: 'create_payroll_cycle',
  label: 'Open a payroll cycle',
  description: 'Open a new payroll cycle for a month. Headcount is counted from everyone ACTIVE at the time it is created.',
  min: 'ADMIN', mutates: true,
  input: cycleInput,
  async prepare(i) {
    if (await db.payrollCycle.findUnique({ where: { period: i.period } })) throw new ToolError(`There is already a payroll cycle for ${i.period}.`)
    const cut = day(i.cutoffDate), pay = day(i.payDate)
    if (pay < cut) throw new ToolError('The pay date is before the cut-off.')
    const headcount = await db.employee.count({ where: { status: 'ACTIVE' } })
    return `Open payroll for ${i.period}: cut-off ${fmtDate(cut)}, pay date ${fmtDate(pay)}, ${headcount} people, ${usd(i.totalUsd)}.`
  },
  async run(i) {
    const headcount = await db.employee.count({ where: { status: 'ACTIVE' } })
    const c = await db.payrollCycle.create({ data: { period: i.period, cutoffDate: day(i.cutoffDate), payDate: day(i.payDate), headcount, totalUsd: i.totalUsd } })
    return { cycleId: c.id, headcount }
  },
})

const cycleId = z.object({ id: id('payroll cycle') })
async function cycle(cid: string, want: 'OPEN' | 'APPROVED') {
  const c = await db.payrollCycle.findUnique({ where: { id: cid } })
  if (!c) throw new ToolError('No payroll cycle has that id.')
  if (c.status !== want) throw new ToolError(`The ${c.period} cycle is ${label(c.status).toLowerCase()}, not ${label(want).toLowerCase()}.`)
  return c
}
const approvePayroll = tool({
  name: 'approve_payroll',
  label: 'Approve payroll',
  description: 'Approve an OPEN payroll cycle so it can be funded.',
  min: 'ADMIN', mutates: true, input: cycleId,
  async prepare({ id: cid }) {
    const c = await cycle(cid, 'OPEN')
    return `Approve payroll for ${c.period}: ${c.headcount} people, ${usd(c.totalUsd)}, paid ${fmtDate(c.payDate)}.`
  },
  async run({ id: cid }, { me }) {
    if (!has(me, 'finance.pay')) throw new ToolError('Only people with payroll permission can approve payroll.')
    await cycle(cid, 'OPEN')
    await recomputeOpenPayroll()
    await db.payrollCycle.update({ where: { id: cid }, data: { status: 'APPROVED', approvedBy: me.name, approvedAt: new Date() } })
    return { status: 'APPROVED' }
  },
})
const markPayrollPaid = tool({
  name: 'mark_payroll_paid',
  label: 'Mark payroll paid',
  description: 'Mark an APPROVED payroll cycle as funded and paid.',
  min: 'ADMIN', mutates: true, input: cycleId,
  async prepare({ id: cid }) {
    const c = await cycle(cid, 'APPROVED')
    return `Mark ${c.period} payroll (${usd(c.totalUsd)}) as paid.`
  },
  async run({ id: cid }, { me }) {
    if (!has(me, 'finance.pay')) throw new ToolError('Only people with payroll permission can mark payroll paid.')
    await cycle(cid, 'APPROVED')
    await db.payrollCycle.update({ where: { id: cid }, data: { status: 'PAID' } })
    await bookPayroll(cid, actorOf(me))
    return { status: 'PAID', bookedToLedger: true }
  },
})

const docInput = z.object({
  name: z.string().min(3).max(120).describe('File name, ending in .md'),
  kind: DOC, content: z.string().min(20).max(100_000).describe('The full document in Markdown'),
  employeeId: z.string().optional().describe('Attach to this person. Leave empty for a company-wide document everyone can read.'),
})
const createDocument = tool({
  name: 'create_document',
  label: 'Save a document',
  description: 'Write and save a document (offer letter, contract draft, policy, handbook page, onboarding plan, termination letter) to Documents. Personal documents are visible to the person and managers; company-wide ones to everyone. Show the user a short outline in your reply; the confirmation shows the title.',
  min: 'MANAGER', mutates: true,
  input: docInput,
  async prepare(i) {
    const who = i.employeeId ? (await person(i.employeeId)).name : 'company-wide'
    return `Save “${i.name}” (${label(i.kind).toLowerCase()}, ${who}, ${i.content.length.toLocaleString('en-US')} characters).`
  },
  async run(i, { me }) {
    const name = /\.(md|txt)$/i.test(i.name) ? i.name : `${i.name}.md`
    const data = Buffer.from(i.content, 'utf8')
    const d = await db.document.create({ data: { name, kind: i.kind, mimeType: 'text/markdown', size: data.length, data, employeeId: i.employeeId || null, uploadedBy: `${me.name} (HR assistant)` } })
    return { documentId: d.id, download: `/api/documents/${d.id}` }
  },
})

const taskInput = z.object({ title: z.string().min(3).max(120), detail: z.string().max(500), dueDate: date.optional(), link: z.string().startsWith('/').optional().describe('In-app path, e.g. /people/<id>') })
const createTask = tool({
  name: 'create_task',
  label: 'Add a task',
  description: 'Add a task to the HR task list on the home page.',
  min: 'MANAGER', mutates: true, input: taskInput,
  prepare: (i) => `Add task “${i.title}”${i.dueDate ? `, due ${fmtDate(day(i.dueDate))}` : ''}.`,
  async run(i) {
    const t = await db.task.create({ data: { title: i.title, detail: i.detail, href: i.link ?? '/', dueDate: i.dueDate ? day(i.dueDate) : null } })
    return { taskId: t.id }
  },
})

const taskId = z.object({ id: id('task') })
const completeTask = tool({
  name: 'complete_task',
  label: 'Tick off a task',
  description: 'Mark a task on the HR task list as done.',
  min: 'MANAGER', mutates: true, input: taskId,
  async prepare({ id: tid }) {
    const t = await db.task.findUnique({ where: { id: tid } })
    if (!t) throw new ToolError('No task has that id.')
    if (t.done) throw new ToolError('That task is already done.')
    return `Mark “${t.title}” as done.`
  },
  async run({ id: tid }) {
    await db.task.update({ where: { id: tid }, data: { done: true } })
    return { done: true }
  },
})

const annInput = z.object({ title: z.string().min(3).max(120), body: z.string().min(3).max(600) })
const postAnnouncement = tool({
  name: 'post_announcement',
  label: 'Post an announcement',
  description: 'Show an announcement banner to everyone on the home page.',
  min: 'ADMIN', mutates: true, input: annInput,
  prepare: (i) => `Post to everyone: “${i.title}”. ${i.body}`,
  async run(i) {
    const a = await db.announcement.create({ data: i })
    return { announcementId: a.id }
  },
})

/* ------------------------------------------------- workflows, finance, IT */

const listApprovals = tool({
  name: 'list_approvals',
  label: 'Checked your approvals',
  description: 'List the approvals and tasks across HR, finance and IT that are waiting on the user (pay for a new hire, final pay, expenses, bills, access requests, equipment). Point the user to /approvals to act on them; you cannot approve on their behalf.',
  min: 'EMPLOYEE',
  input: z.object({}),
  async run(_, { me }) {
    const items = await inboxFor(me, 50)
    return items.map((s) => ({ step: s.title, area: s.area, kind: s.mode, workflow: s.run.title, due: iso(s.dueDate), note: s.note, link: `/workflows/${s.runId}` }))
  },
})

const listWorkflows = tool({
  name: 'list_workflows',
  label: 'Looked up workflows',
  description: 'List workflows (onboarding, offboarding, role and pay changes, expenses, access requests, vendor bank changes, bill payments) with their progress and what each is waiting on. Filter by person or status.',
  min: 'MANAGER',
  input: z.object({ employeeId: z.string().optional(), status: z.enum(['RUNNING', 'COMPLETED', 'DECLINED', 'CANCELLED']).optional() }),
  async run({ employeeId, status }) {
    const runs = await db.workflowRun.findMany({
      where: { ...(employeeId ? { employeeId } : {}), ...(status ? { status } : {}) },
      include: { steps: { orderBy: { position: 'asc' } } }, orderBy: { createdAt: 'desc' }, take: 30,
    })
    return runs.map((r) => ({
      title: r.title, type: DEFINITIONS[r.kind]?.label, status: r.status, started: iso(r.createdAt), link: `/workflows/${r.id}`,
      waitingOn: r.steps.filter((s) => s.status === 'WAITING' || s.status === 'FAILED').map((s) => `${s.title} (${s.area}${s.note ? `: ${s.note}` : ''})`),
      done: r.steps.filter((s) => s.status === 'DONE' || s.status === 'SKIPPED').length, steps: r.steps.length,
    }))
  },
})

const expenseInput = z.object({
  category: z.enum(EXPENSE_CATEGORIES as [string, ...string[]]), description: z.string().min(3).max(300),
  amount: z.number().positive(), currency: z.string().regex(/^[A-Z]{3}$/), spentOn: date,
})
const submitExpense = tool({
  name: 'submit_expense',
  label: 'Claim an expense',
  description: 'Submit an expense claim for the user. Their manager approves it (and finance too if it is over the policy limit), then it is paid with the next payroll.',
  min: 'EMPLOYEE', mutates: true, input: expenseInput,
  async prepare(i, { me }) {
    if (!me.employeeId) throw new ToolError('The user has no employee profile, so there is no one to reimburse.')
    const usdv = toUsd(i.amount, i.currency)
    if (usdv == null) throw new ToolError(`No rate for ${i.currency}. Ask for the amount in USD or a major currency.`)
    if (day(i.spentOn) > new Date()) throw new ToolError('The date is in the future.')
    const pol = expensePolicy(i.category, usdv)
    return `Claim ${i.currency} ${i.amount.toLocaleString('en-US')} for ${i.category.toLowerCase()} on ${fmtDate(day(i.spentOn))}: ${i.description}.${pol.over ? ` Over the ${usd(pol.limit)} limit, so finance approves too.` : ''}`
  },
  async run(i, { me }) {
    if (!me.employeeId) throw new ToolError('No employee profile.')
    const usdv = toUsd(i.amount, i.currency)!
    const c = await db.expenseClaim.create({ data: { employeeId: me.employeeId, category: i.category, description: i.description, amount: i.amount, currency: i.currency, amountUsd: usdv, spentOn: day(i.spentOn), overPolicy: expensePolicy(i.category, usdv).over } })
    const run = await emit({ type: 'expense.submitted', claimId: c.id }, actorOf(me))
    return { claimId: c.id, workflow: run ? `/workflows/${run.id}` : null }
  },
})

const accessInput = z.object({ app: z.string().min(2).describe('App name, e.g. Figma'), employeeId: z.string().optional().describe('Leave empty for the user themselves'), reason: z.string().max(300).optional() })
async function findApp(name: string) {
  const app = await db.softwareApp.findFirst({ where: { name: { equals: name, mode: 'insensitive' } } })
  if (!app) {
    const all = await db.softwareApp.findMany({ select: { name: true } })
    throw new ToolError(`No app called ${name}. The catalogue has: ${all.map((a) => a.name).join(', ')}.`)
  }
  return app
}
const requestAppAccess = tool({
  name: 'request_app_access',
  label: 'Request app access',
  description: 'Request an app account. Standard apps for the person’s department are created straight away; others need IT approval.',
  min: 'EMPLOYEE', mutates: true, input: accessInput,
  async prepare(i, { me }) {
    const employeeId = i.employeeId || me.employeeId
    if (!employeeId) throw new ToolError('Say who the access is for.')
    if (employeeId !== me.employeeId && !has(me, 'it.manage')) throw new ToolError('Only IT can request access for someone else.')
    const [app, p] = await Promise.all([findApp(i.app), person(employeeId)])
    const cur = await db.appAccess.findUnique({ where: { appId_employeeId: { appId: app.id, employeeId } } })
    if (cur?.status === 'ACTIVE') throw new ToolError(`${p.name} already has ${app.name}.`)
    if (cur?.status === 'REQUESTED') throw new ToolError('That request is already waiting.')
    return `Request ${app.name} for ${p.id === me.employeeId ? 'you' : p.name}${i.reason ? ` (${i.reason})` : ''}.`
  },
  async run(i, { me }) {
    const employeeId = (i.employeeId || me.employeeId)!
    const app = await findApp(i.app)
    const run = await emit({ type: 'access.requested', employeeId, appId: app.id, reason: i.reason }, actorOf(me))
    return { workflow: run ? `/workflows/${run.id}` : null }
  },
})

export const TOOLS: AgentTool[] = [
  searchPeople, getPerson, listTimeOff, listDocuments, readDocument, workforceSummary, listPayroll, listInvoices, listTasks,
  onboardPerson, updatePerson, offboardPerson, requestTimeOff, decideTimeOff,
  createPayrollCycle, approvePayroll, markPayrollPaid, createDocument, createTask, completeTask, postAnnouncement,
  listApprovals, listWorkflows, submitExpense, requestAppAccess,
]

export const toolsFor = (role: Role) => TOOLS.filter((t) => can({ role } as SessionUser, t.min))
export const findTool = (name: string) => TOOLS.find((t) => t.name === name)
