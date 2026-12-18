/**
 * Business events. Anything that changes a person, money or access emits one
 * event here; the event is written to the audit trail and starts the workflow
 * that tells HR, finance and IT what to do. Pages, server actions and the HR
 * director all go through this, so the rules live in one place.
 */
import type { Employee, Role } from '@prisma/client'
import { db } from './db'
import { audit, type Actor } from './audit'
import { startWorkflow } from './workflow/engine'

export type BusinessEvent =
  | { type: 'employee.hired'; employeeId: string }
  | { type: 'employee.leaving'; employeeId: string; lastDay: string; reason?: string; newManagerId?: string | null }
  | { type: 'employee.role_changed'; employeeId: string; from: RoleSnapshot; to: RoleSnapshot }
  | { type: 'employee.pay_change_requested'; employeeId: string; amount?: number; currency?: string; recipientId?: string }
  | { type: 'expense.submitted'; claimId: string }
  | { type: 'access.requested'; employeeId: string; appId: string; reason?: string }
  | { type: 'vendor.bank_change_requested'; vendorId: string; last4: string; recipientId?: string }
  | { type: 'bill.received'; billId: string }
  | { type: 'user.access_change_requested'; userId: string; role: Role; grants: string[]; disabled: boolean; summary: string }

export type RoleSnapshot = { title: string; department: string; managerId: string | null }
export const snapshot = (e: Pick<Employee, 'title' | 'department' | 'managerId'>): RoleSnapshot => ({ title: e.title, department: e.department, managerId: e.managerId })

async function openRun(kind: 'ONBOARDING' | 'OFFBOARDING' | 'PAY_CHANGE', employeeId: string) {
  return db.workflowRun.findFirst({ where: { kind, employeeId, status: 'RUNNING' } })
}

export async function emit(e: BusinessEvent, actor: Actor) {
  switch (e.type) {
    case 'employee.hired': {
      const p = await db.employee.findUniqueOrThrow({ where: { id: e.employeeId } })
      await audit({ actor, action: e.type, area: 'HR', entityType: 'Employee', entityId: p.id, summary: `Hired ${p.name} as ${p.title}, ${p.department}` })
      if (await openRun('ONBOARDING', p.id)) return null
      return startWorkflow({ kind: 'ONBOARDING', subjectType: 'Employee', subjectId: p.id, employeeId: p.id, actor })
    }
    case 'employee.leaving': {
      const p = await db.employee.findUniqueOrThrow({ where: { id: e.employeeId } })
      await audit({ actor, action: e.type, area: 'HR', entityType: 'Employee', entityId: p.id, summary: `Started offboarding for ${p.name}, last day ${e.lastDay}`, data: { reason: e.reason ?? null } })
      if (await openRun('OFFBOARDING', p.id)) throw new Error(`${p.name} is already being offboarded.`)
      // Stop onboarding if they leave before finishing it.
      const onb = await openRun('ONBOARDING', p.id)
      if (onb) {
        await db.workflowStep.updateMany({ where: { runId: onb.id, status: { in: ['PENDING', 'WAITING', 'FAILED'] } }, data: { status: 'SKIPPED', note: 'Stopped: offboarding started' } })
        await db.workflowRun.update({ where: { id: onb.id }, data: { status: 'CANCELLED', completedAt: new Date() } })
      }
      return startWorkflow({
        kind: 'OFFBOARDING', subjectType: 'Employee', subjectId: p.id, employeeId: p.id, actor,
        data: { lastDay: e.lastDay, reason: e.reason ?? null, newManagerId: e.newManagerId ?? null },
      })
    }
    case 'employee.role_changed': {
      const p = await db.employee.findUniqueOrThrow({ where: { id: e.employeeId } })
      const changes = (['title', 'department', 'managerId'] as const).filter((k) => e.from[k] !== e.to[k])
      if (!changes.length) return null
      await audit({ actor, action: e.type, area: 'HR', entityType: 'Employee', entityId: p.id, summary: `${p.name}: ${changes.map((k) => `${k} ${e.from[k] ?? '—'} → ${e.to[k] ?? '—'}`).join(', ')}` })
      // Only a department change affects access.
      if (e.from.department === e.to.department) return null
      return startWorkflow({ kind: 'ROLE_CHANGE', subjectType: 'Employee', subjectId: p.id, employeeId: p.id, actor, data: { from: e.from, to: e.to } })
    }
    case 'employee.pay_change_requested': {
      const p = await db.employee.findUniqueOrThrow({ where: { id: e.employeeId } })
      await audit({ actor, action: e.type, area: 'FINANCE', entityType: 'Employee', entityId: p.id, summary: `Requested ${[e.amount != null ? `pay change to ${e.currency} ${e.amount}` : '', e.recipientId ? 'new payout recipient' : ''].filter(Boolean).join(' and ')} for ${p.name}` })
      const open = await openRun('PAY_CHANGE', p.id)
      if (open) throw new Error(`${p.name} already has a pay change waiting for approval.`)
      return startWorkflow({ kind: 'PAY_CHANGE', subjectType: 'Employee', subjectId: p.id, employeeId: p.id, actor, data: { amount: e.amount ?? null, currency: e.currency ?? null, recipientId: e.recipientId ?? null } })
    }
    case 'expense.submitted': {
      const c = await db.expenseClaim.findUniqueOrThrow({ where: { id: e.claimId } })
      await audit({ actor, action: e.type, area: 'FINANCE', entityType: 'ExpenseClaim', entityId: c.id, summary: `${c.category} expense ${c.currency} ${c.amount}: ${c.description}` })
      return startWorkflow({
        kind: 'EXPENSE', subjectType: 'ExpenseClaim', subjectId: c.id, employeeId: c.employeeId, actor,
        data: { category: c.category, amountUsd: Number(c.amountUsd) },
      })
    }
    case 'access.requested': {
      const app = await db.softwareApp.findUniqueOrThrow({ where: { id: e.appId } })
      await db.appAccess.upsert({
        where: { appId_employeeId: { appId: app.id, employeeId: e.employeeId } },
        create: { appId: app.id, employeeId: e.employeeId, status: 'REQUESTED', reason: e.reason ?? null },
        update: { status: 'REQUESTED', reason: e.reason ?? null, revokedAt: null },
      })
      await audit({ actor, action: e.type, area: 'IT', entityType: 'SoftwareApp', entityId: app.id, summary: `Requested ${app.name} access${e.reason ? `: ${e.reason}` : ''}`, data: { employeeId: e.employeeId } })
      return startWorkflow({ kind: 'ACCESS_REQUEST', subjectType: 'SoftwareApp', subjectId: app.id, employeeId: e.employeeId, actor, data: { appId: app.id, appName: app.name, reason: e.reason ?? null } })
    }
    case 'vendor.bank_change_requested': {
      // Payments to this vendor are held until a second person verifies the change.
      const v = await db.vendor.update({ where: { id: e.vendorId }, data: { pendingBankLast4: e.last4, bankVerified: false } })
      await audit({ actor, action: e.type, area: 'FINANCE', entityType: 'Vendor', entityId: v.id, summary: `New bank details for ${v.name} (ending ${e.last4}); payments held until verified` })
      return startWorkflow({ kind: 'VENDOR_BANK_CHANGE', subjectType: 'Vendor', subjectId: v.id, actor, data: { vendorName: v.name, last4: e.last4, recipientId: e.recipientId ?? null } })
    }
    case 'user.access_change_requested': {
      const u = await db.user.findUniqueOrThrow({ where: { id: e.userId } })
      await audit({ actor, action: e.type, area: 'IT', entityType: 'User', entityId: u.id, summary: `Asked to give ${u.name} more access: ${e.summary}` })
      if (await db.workflowRun.findFirst({ where: { kind: 'ACCESS_CHANGE', subjectId: u.id, status: 'RUNNING' } })) throw new Error(`${u.name} already has a permission change waiting for approval.`)
      return startWorkflow({ kind: 'ACCESS_CHANGE', subjectType: 'User', subjectId: u.id, employeeId: u.employeeId, actor, data: { userName: u.name, role: e.role, grants: e.grants, disabled: e.disabled, summary: e.summary } })
    }
    case 'bill.received': {
      const b = await db.bill.findUniqueOrThrow({ where: { id: e.billId }, include: { vendor: true } })
      await audit({ actor, action: e.type, area: 'FINANCE', entityType: 'Bill', entityId: b.id, summary: `Bill ${b.number} from ${b.vendor.name}, USD ${b.amountUsd}` })
      return startWorkflow({
        kind: 'BILL_PAYMENT', subjectType: 'Bill', subjectId: b.id, actor,
        data: { vendorName: b.vendor.name, number: b.number, amountUsd: Number(b.amountUsd), dueDate: b.dueDate.toISOString().slice(0, 10) },
      })
    }
  }
}
