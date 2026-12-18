/**
 * The cross-team processes, written once. Each step says which team owns it
 * (HR, finance, IT), whether it runs by itself, needs an approval, or is a task
 * for a person, and what it waits for. Levels follow the automation map: rule
 * based work is automatic; money, access and anything final has a person.
 */
import type { WorkflowKind } from '@prisma/client'
import { db } from '@/lib/db'
import { fmtDate } from '@/lib/dates'
import { money, usd } from '@/lib/format'
import { defaultFor, grantDefaultApps, post, recomputeOpenPayroll, revokeAllApps } from '@/lib/ops'
import { checkContract, payBill, provisionAccount, sendContract } from '@/lib/integrations'
import { StepError, type RunCtx, type WorkflowDef } from './types'

const day = (s: unknown) => (typeof s === 'string' ? new Date(s + 'T00:00:00Z') : null)
const addDays = (d: Date, n: number) => new Date(d.getTime() + n * 86_400_000)
const who = (c: { employee: { name: string } | null }) => c.employee?.name ?? 'someone'
const need = <T>(v: T | null | undefined, what: string): T => {
  if (v == null) throw new StepError(`${what} no longer exists.`)
  return v
}

async function payrollNote() {
  const r = await recomputeOpenPayroll()
  return r ? `${r.cycle.period} payroll now ${r.headcount} people, ${usd(r.totalUsd)}` : 'No open payroll cycle yet; it will be included when the next one opens'
}

async function reserveLaptop(c: RunCtx) {
  const e = need(c.employee, 'The employee')
  const has = await db.asset.findFirst({ where: { employeeId: e.id, kind: 'LAPTOP', status: { in: ['ASSIGNED', 'SHIPPING'] } } })
  if (has) return `${has.model} (${has.tag}) is already assigned`
  const a = await db.asset.findFirst({ where: { kind: 'LAPTOP', status: 'IN_STOCK' }, orderBy: { createdAt: 'asc' } })
  if (!a) return null
  await db.asset.update({ where: { id: a.id }, data: { status: 'SHIPPING', employeeId: e.id } })
  return `Reserved ${a.model} (${a.tag}) to ship to ${e.country}`
}

/* ------------------------------------------------------------------ HR */

const onboarding: WorkflowDef = {
  kind: 'ONBOARDING', area: 'HR', label: 'Onboarding',
  title: (v) => `Onboard ${who(v)}`,
  steps: [
    {
      key: 'record', title: 'Open the HR record', area: 'HR', mode: 'AUTO',
      async run({ employee }) {
        const e = need(employee, 'The employee')
        if (e.status === 'INVITED') await db.employee.update({ where: { id: e.id }, data: { status: 'ONBOARDING' } })
        return `${e.name} is now onboarding, starting ${fmtDate(e.startDate)}`
      },
    },
    {
      key: 'contract_send', title: 'Send the contract for e-signature', area: 'HR', mode: 'AUTO', after: ['record'], approver: 'people.manage',
      async run({ employee }) {
        const r = await sendContract(need(employee, 'The employee'))
        return r.state === 'sent' ? r.note : { wait: r.note }
      },
      async onDone() { return 'Sent by hand' },
    },
    {
      key: 'contract', title: 'Contract signed', area: 'HR', mode: 'AUTO', after: ['contract_send'],
      approver: 'people.manage', due: (v) => (v.employee ? addDays(v.employee.startDate, -7) : null),
      async run({ employee }) {
        const r = await checkContract(need(employee, 'The employee'))
        return r.state === 'signed' ? r.note : { wait: r.note }
      },
      async onDone() { return 'Confirmed signed by hand' },
    },
    {
      key: 'payroll', area: 'FINANCE', mode: 'APPROVAL', after: ['record'], approver: 'finance.approve',
      title: (v) => v.employee?.salaryAmount ? `Approve ${money(v.employee.salaryAmount, v.employee.salaryCurrency)} a month for payroll` : 'Confirm pay details for payroll',
      due: (v) => (v.employee ? addDays(v.employee.startDate, -5) : null),
    },
    { key: 'payroll_add', title: 'Add to the next payroll cycle', area: 'FINANCE', mode: 'AUTO', after: ['payroll'], run: payrollNote },
    {
      key: 'accounts', title: 'Create accounts for the department’s standard apps', area: 'IT', mode: 'AUTO', after: ['record'],
      async run({ employee }) {
        const e = need(employee, 'The employee')
        const { granted, notes } = await grantDefaultApps(e, 'Onboarding workflow')
        return [granted.length ? `Gave ${granted.join(', ')}` : 'Already has the standard apps', ...notes].join('. ')
      },
    },
    {
      key: 'laptop', title: 'Reserve a laptop from stock', area: 'IT', mode: 'AUTO', after: ['record'], approver: 'it.manage',
      async run(c) {
        const n = await reserveLaptop(c)
        return n ?? { wait: 'No laptop in stock. Order one, add it under IT › Devices, then run this again or mark it done.' }
      },
      async onDone(c) { return (await reserveLaptop(c)) ?? 'Marked done by hand' },
    },
    {
      key: 'ship', title: 'Ship the laptop and confirm it arrived', area: 'IT', mode: 'TASK', after: ['laptop'], approver: 'it.manage',
      due: (v) => (v.employee ? addDays(v.employee.startDate, -2) : null),
      async onDone({ employee }) {
        const e = need(employee, 'The employee')
        const r = await db.asset.updateMany({ where: { employeeId: e.id, status: 'SHIPPING' }, data: { status: 'ASSIGNED' } })
        return r.count ? `${r.count} device${r.count === 1 ? '' : 's'} marked delivered` : undefined
      },
    },
    {
      key: 'welcome', title: 'Plan the first week: buddy, intro meetings, goals', area: 'HR', mode: 'TASK', after: ['contract'],
      approver: 'people.manage', due: (v) => v.employee?.startDate ?? null,
    },
    {
      key: 'activate', title: 'Mark as active on the start date', area: 'HR', mode: 'AUTO',
      after: ['contract', 'payroll_add', 'accounts', 'ship', 'welcome'], due: (v) => v.employee?.startDate ?? null,
      async run({ employee }) {
        const e = need(employee, 'The employee')
        if (e.status === 'OFFBOARDED') return 'Skipped: already offboarded'
        await db.employee.update({ where: { id: e.id }, data: { status: 'ACTIVE' } })
        return `${e.name} is active`
      },
    },
  ],
}

const offboarding: WorkflowDef = {
  kind: 'OFFBOARDING', area: 'HR', label: 'Offboarding',
  title: (v) => `Offboard ${who(v)}${v.data.lastDay ? `, last day ${fmtDate(day(v.data.lastDay)!)}` : ''}`,
  steps: [
    {
      key: 'reports', title: 'Move direct reports to their new manager', area: 'HR', mode: 'AUTO', after: [],
      async run({ employee, data }) {
        const e = need(employee, 'The employee')
        const n = await db.employee.count({ where: { managerId: e.id } })
        if (!n) return 'No direct reports'
        if (!data.newManagerId) return { wait: `${e.name} manages ${n} people. Move them to a new manager on their profiles, then mark this done.` }
        await db.employee.updateMany({ where: { managerId: e.id }, data: { managerId: data.newManagerId } })
        const m = await db.employee.findUnique({ where: { id: data.newManagerId } })
        return `Moved ${n} to ${m?.name ?? 'the new manager'}`
      },
      async onDone({ employee }) {
        const n = await db.employee.count({ where: { managerId: need(employee, 'The employee').id } })
        if (n) throw new StepError(`They still manage ${n} people. Move them first.`)
      },
    },
    {
      key: 'final_pay', area: 'FINANCE', mode: 'APPROVAL', after: [], approver: 'finance.approve',
      title: (v) => `Approve final pay for ${who(v)} (notice, unused leave, ${v.employee?.country ?? 'local'} rules)`,
      due: (v) => (day(v.data.lastDay) ? addDays(day(v.data.lastDay)!, -3) : null),
    },
    {
      key: 'exit', title: 'Hold the exit conversation and send final documents', area: 'HR', mode: 'TASK', after: [], approver: 'people.manage',
      due: (v) => day(v.data.lastDay),
    },
    {
      key: 'access', title: 'Revoke app access and turn off the Befound login', area: 'IT', mode: 'AUTO', after: [],
      due: (v) => day(v.data.lastDay),
      async run({ employee }) {
        const e = need(employee, 'The employee')
        const u = await db.user.findUnique({ where: { employeeId: e.id } })
        if (u) {
          await db.user.update({ where: { id: u.id }, data: { disabled: true } })
          await db.session.deleteMany({ where: { userId: u.id } })
        }
        const { names, notes } = await revokeAllApps(e.id)
        return [names.length ? `Revoked ${names.join(', ')}` : 'No app accounts', u ? 'login turned off' : '', ...notes].filter(Boolean).join('. ')
      },
    },
    {
      key: 'assets', title: 'Request equipment return', area: 'IT', mode: 'AUTO', after: [],
      async run({ employee }) {
        const e = need(employee, 'The employee')
        const items = await db.asset.findMany({ where: { employeeId: e.id, status: { in: ['ASSIGNED', 'SHIPPING'] } } })
        if (!items.length) return { note: 'No company equipment', skip: ['returned'] }
        await db.asset.updateMany({ where: { id: { in: items.map((a) => a.id) } }, data: { status: 'RETURN_PENDING' } })
        return `Return requested: ${items.map((a) => `${a.model} (${a.tag})`).join(', ')}`
      },
    },
    {
      key: 'returned', title: 'Confirm the equipment came back', area: 'IT', mode: 'TASK', after: ['assets'], approver: 'it.manage',
      due: (v) => (day(v.data.lastDay) ? addDays(day(v.data.lastDay)!, 14) : null),
      async onDone({ employee }) {
        const r = await db.asset.updateMany({ where: { employeeId: need(employee, 'The employee').id, status: 'RETURN_PENDING' }, data: { status: 'IN_STOCK', employeeId: null } })
        return `${r.count} back in stock`
      },
    },
    {
      key: 'close', title: 'Mark as offboarded and remove from payroll', area: 'HR', mode: 'AUTO',
      after: ['reports', 'final_pay', 'exit', 'access'], due: (v) => day(v.data.lastDay),
      async run({ employee }) {
        const e = need(employee, 'The employee')
        await db.employee.update({ where: { id: e.id }, data: { status: 'OFFBOARDED' } })
        return `Offboarded. ${await payrollNote()}`
      },
    },
  ],
}

const roleChange: WorkflowDef = {
  kind: 'ROLE_CHANGE', area: 'HR', label: 'Role change',
  title: (v) => `${who(v)} moves to ${v.data.to?.title ?? 'a new role'}, ${v.data.to?.department ?? ''}`.replace(/, $/, ''),
  steps: [
    {
      key: 'grant', title: 'Give the new department’s standard apps', area: 'IT', mode: 'AUTO',
      async run({ employee, data }) {
        const e = need(employee, 'The employee')
        const { granted: made, notes } = await grantDefaultApps(e, 'Role change workflow')
        const apps = await db.softwareApp.findMany()
        const oldOnly = defaultFor(apps, data.from?.department ?? '').filter((a) => !defaultFor(apps, e.department).some((b) => b.id === a.id))
        const stillHas = await db.appAccess.findMany({ where: { employeeId: e.id, status: 'ACTIVE', appId: { in: oldOnly.map((a) => a.id) } }, include: { app: true } })
        const note = [made.length ? `Gave ${made.join(', ')}` : 'No new apps needed', ...notes].join('. ')
        return stillHas.length ? { note: `${note}. Review: ${stillHas.map((a) => a.app.name).join(', ')}` } : { note, skip: ['review'] }
      },
    },
    { key: 'review', title: 'Review access left over from the previous team', area: 'IT', mode: 'TASK', approver: 'it.manage' },
  ],
}

const payChange: WorkflowDef = {
  kind: 'PAY_CHANGE', area: 'FINANCE', label: 'Pay change',
  title: (v) => `Pay change for ${who(v)}`,
  steps: [
    {
      key: 'approve', area: 'FINANCE', mode: 'APPROVAL', approver: 'finance.approve', fourEyes: true,
      title: (v) => [
        v.data.amount != null ? `Approve pay change: ${money(v.employee?.salaryAmount ?? null, v.employee?.salaryCurrency ?? null)} → ${v.data.currency} ${Number(v.data.amount).toLocaleString('en-US')} a month` : null,
        v.data.recipientId ? `${v.data.amount != null ? 'and' : 'Approve'} new Wise payout recipient ${v.data.recipientId}` : null,
      ].filter(Boolean).join(' '),
    },
    {
      key: 'apply', title: 'Update the record and payroll', area: 'FINANCE', mode: 'AUTO',
      async run({ employee, data }) {
        const e = need(employee, 'The employee')
        await db.employee.update({
          where: { id: e.id },
          data: { ...(data.amount != null ? { salaryAmount: data.amount, salaryCurrency: data.currency } : {}), ...(data.recipientId ? { payoutRecipientId: data.recipientId } : {}) },
        })
        return await payrollNote()
      },
    },
  ],
}

/* ------------------------------------------------------------- finance */

const expense: WorkflowDef = {
  kind: 'EXPENSE', area: 'FINANCE', label: 'Expense claim',
  title: (v) => `${who(v)}: ${v.data.category} expense, ${usd(v.data.amountUsd ?? 0)}`,
  steps: [
    {
      key: 'policy', title: 'Check against the expense policy', area: 'FINANCE', mode: 'AUTO',
      async run({ run }) {
        const c = need(await db.expenseClaim.findUnique({ where: { id: run.subjectId } }), 'The claim')
        return c.overPolicy
          ? `Over the policy limit for ${c.category}, so finance approves too`
          : { note: 'Within policy', skip: ['finance'] }
      },
    },
    { key: 'manager', title: 'Manager approves', area: 'FINANCE', mode: 'APPROVAL', approver: 'manager' },
    { key: 'finance', title: 'Finance approves an over-limit claim', area: 'FINANCE', mode: 'APPROVAL', approver: 'finance.approve' },
    {
      key: 'queue', title: 'Add the reimbursement to the next payroll', area: 'FINANCE', mode: 'AUTO', after: ['manager', 'finance'],
      async run({ run }) {
        const cycle = await db.payrollCycle.findFirst({ where: { status: 'OPEN' }, orderBy: { period: 'asc' } })
        await db.expenseClaim.update({ where: { id: run.subjectId }, data: { status: 'APPROVED', payrollPeriod: cycle?.period ?? null } })
        return await payrollNote()
      },
    },
  ],
  async onDecline({ run }) { await db.expenseClaim.updateMany({ where: { id: run.subjectId, status: 'SUBMITTED' }, data: { status: 'REJECTED' } }) },
}

const vendorBank: WorkflowDef = {
  kind: 'VENDOR_BANK_CHANGE', area: 'FINANCE', label: 'Vendor bank change',
  title: (v) => `Verify new bank details for ${v.data.vendorName}`,
  steps: [
    {
      key: 'callback', area: 'FINANCE', mode: 'TASK', approver: 'finance.approve',
      title: (v) => `Call ${v.data.vendorName} on the number already on file and confirm the account ending ${v.data.last4}${v.data.recipientId ? ` (Wise recipient ${v.data.recipientId})` : ''}`,
    },
    { key: 'approve', title: 'Approve the new bank details', area: 'FINANCE', mode: 'APPROVAL', approver: 'finance.approve', fourEyes: true },
    {
      key: 'apply', title: 'Switch payments to the new account', area: 'FINANCE', mode: 'AUTO',
      async run({ run, data }) {
        const v = need(await db.vendor.findUnique({ where: { id: run.subjectId } }), 'The vendor')
        await db.vendor.update({ where: { id: v.id }, data: { bankLast4: v.pendingBankLast4 ?? v.bankLast4, pendingBankLast4: null, bankVerified: true, ...(data.recipientId ? { payoutRecipientId: data.recipientId } : {}) } })
        return `Payments to ${v.name} now go to the account ending ${v.pendingBankLast4}`
      },
    },
  ],
  async onDecline({ run }) {
    const v = await db.vendor.findUnique({ where: { id: run.subjectId } })
    if (v) await db.vendor.update({ where: { id: v.id }, data: { pendingBankLast4: null, bankVerified: Boolean(v.bankLast4) } })
  },
}

async function billCheck({ run }: RunCtx) {
  const b = need(await db.bill.findUnique({ where: { id: run.subjectId }, include: { vendor: true } }), 'The bill')
  if (!b.vendor.bankVerified) return null
  const dup = await db.bill.findFirst({
    where: { id: { not: b.id }, vendorId: b.vendorId, amountUsd: b.amountUsd, status: { not: 'REJECTED' }, createdAt: { gte: addDays(new Date(), -60) } },
  })
  return dup ? `Possible duplicate of ${dup.number}; check before approving` : 'Vendor verified, no duplicates found'
}

const billPayment: WorkflowDef = {
  kind: 'BILL_PAYMENT', area: 'FINANCE', label: 'Bill payment',
  title: (v) => `Pay ${v.data.vendorName} ${v.data.number}, ${usd(v.data.amountUsd ?? 0)}`,
  steps: [
    {
      key: 'check', title: 'Check the vendor and look for duplicates', area: 'FINANCE', mode: 'AUTO', approver: 'finance.approve',
      async run(c) { return (await billCheck(c)) ?? { wait: 'The vendor’s bank details aren’t verified. Finish the bank check first, then run this again.' } },
      async onDone(c) {
        const n = await billCheck(c)
        if (!n) throw new StepError('The vendor’s bank details still aren’t verified.')
        return n
      },
    },
    {
      key: 'approve', title: 'Approve the bill', area: 'FINANCE', mode: 'APPROVAL', approver: 'finance.approve',
      due: (v) => day(v.data.dueDate),
      async onDone({ run }) { await db.bill.update({ where: { id: run.subjectId }, data: { status: 'APPROVED' } }) },
    },
    {
      key: 'release', title: 'Release the payment', area: 'FINANCE', mode: 'APPROVAL', approver: 'finance.pay', fourEyes: true,
      due: (v) => day(v.data.dueDate),
      async onDone({ run }) {
        const b = need(await db.bill.findUnique({ where: { id: run.subjectId }, include: { vendor: true } }), 'The bill')
        if (!b.vendor.bankVerified) throw new StepError('The vendor’s bank details changed and aren’t verified yet. Payment is on hold.')
        let sent
        try { sent = await payBill(b, b.vendor) } catch (e) { throw new StepError(e instanceof Error ? e.message : String(e)) }
        await db.bill.update({ where: { id: b.id }, data: { status: 'PAID', paidAt: new Date() } })
        await post({ debit: b.vendor.account, credit: 'Cash', amountUsd: Number(b.amountUsd), memo: `${b.vendor.name} ${b.number}`, sourceType: 'Bill', sourceId: b.id })
        return `${sent.note}. Booked to ${b.vendor.account}`
      },
    },
  ],
  async onDecline({ run }) { await db.bill.updateMany({ where: { id: run.subjectId, status: { not: 'PAID' } }, data: { status: 'REJECTED' } }) },
}

/* ------------------------------------------------------------------ IT */

const accessRequest: WorkflowDef = {
  kind: 'ACCESS_REQUEST', area: 'IT', label: 'Access request',
  title: (v) => `${who(v)} needs ${v.data.appName}`,
  steps: [
    {
      key: 'check', title: 'Check whether it’s standard for their role', area: 'IT', mode: 'AUTO',
      async run({ employee, data }) {
        const e = need(employee, 'The employee')
        const app = need(await db.softwareApp.findUnique({ where: { id: data.appId } }), 'The app')
        if (defaultFor([app], e.department).length) return { note: `Standard for ${e.department}`, skip: ['approve'] }
        return app.sensitive ? 'Sensitive app, needs an approval' : `Not standard for ${e.department}, needs an approval`
      },
    },
    { key: 'approve', title: (v) => `Approve ${v.data.appName} access`, area: 'IT', mode: 'APPROVAL', approver: 'it.approve' },
    {
      key: 'grant', title: 'Create the account', area: 'IT', mode: 'AUTO',
      async run({ employee, data, actor }) {
        const e = need(employee, 'The employee')
        const app = need(await db.softwareApp.findUnique({ where: { id: data.appId } }), 'The app')
        const ext = await provisionAccount(app, e)
        await db.appAccess.upsert({
          where: { appId_employeeId: { appId: data.appId, employeeId: e.id } },
          create: { appId: data.appId, employeeId: e.id, status: 'ACTIVE', grantedBy: actor.name, grantedAt: new Date(), reason: data.reason ?? null },
          update: { status: 'ACTIVE', grantedBy: actor.name, grantedAt: new Date(), revokedAt: null },
        })
        return [`${data.appName} access given to ${e.name}`, ext].filter(Boolean).join('. ')
      },
    },
  ],
  async onDecline({ run, data }) {
    if (run.employeeId) await db.appAccess.deleteMany({ where: { appId: data.appId, employeeId: run.employeeId, status: 'REQUESTED' } })
  },
}

/* ---------------------------------------------------------------- access */

const accessChange: WorkflowDef = {
  kind: 'ACCESS_CHANGE', area: 'IT', label: 'Permission change',
  title: (v) => `Give ${v.data.userName} more access`,
  steps: [
    {
      key: 'approve', area: 'IT', mode: 'APPROVAL', approver: 'access.manage', fourEyes: true,
      title: (v) => `Approve: ${v.data.summary}`,
    },
    {
      key: 'apply', title: 'Apply the new access', area: 'IT', mode: 'AUTO', approver: 'access.manage',
      async run({ run, data }) {
        const u = need(await db.user.findUnique({ where: { id: run.subjectId } }), 'The login')
        await db.user.update({ where: { id: u.id }, data: { role: data.role, grants: data.grants, disabled: Boolean(data.disabled) } })
        if (data.disabled) await db.session.deleteMany({ where: { userId: u.id } })
        return `${u.name} now has: ${data.summary}`
      },
    },
  ],
}

export const DEFINITIONS: Partial<Record<WorkflowKind, WorkflowDef>> = {
  ONBOARDING: onboarding, OFFBOARDING: offboarding, ROLE_CHANGE: roleChange, PAY_CHANGE: payChange,
  EXPENSE: expense, VENDOR_BANK_CHANGE: vendorBank, BILL_PAYMENT: billPayment, ACCESS_REQUEST: accessRequest,
  ACCESS_CHANGE: accessChange,
}

