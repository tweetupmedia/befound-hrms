import type { Prisma } from '@prisma/client'

export function usd(v: Prisma.Decimal | number | string): string {
  const n = typeof v === 'number' ? v : Number(v.toString())
  return 'USD ' + n.toLocaleString('en-US', { maximumFractionDigits: 2 })
}

export function money(amount: Prisma.Decimal | null, currency: string | null): string {
  if (amount == null || !currency) return '—'
  return `${currency} ${Number(amount.toString()).toLocaleString('en-US', { maximumFractionDigits: 2 })}`
}

export function initials(name: string): string {
  return name.split(/\s+/).filter(Boolean).map((w) => w[0]).slice(0, 2).join('').toUpperCase()
}

const LABELS: Record<string, string> = {
  EOR: 'EOR', EMPLOYEE: 'Employee', CONTRACTOR: 'Contractor',
  INVITED: 'Invited', ONBOARDING: 'Onboarding', ACTIVE: 'Active', OFFBOARDED: 'Offboarded',
  VACATION: 'Vacation', SICK: 'Sick leave', PERSONAL: 'Personal day', PARENTAL: 'Parental leave',
  PENDING: 'Pending', APPROVED: 'Approved', REJECTED: 'Declined',
  OPEN: 'Open', PAID: 'Paid', DUE: 'Due', OVERDUE: 'Overdue',
  CONTRACT: 'Contract', POLICY: 'Policy', PAYSLIP: 'Payslip', TAX: 'Tax', OTHER: 'Other',
  ADMIN: 'Admin', MANAGER: 'Manager',
  RUNNING: 'In progress', COMPLETED: 'Completed', DECLINED: 'Declined', CANCELLED: 'Cancelled',
  WAITING: 'Waiting', DONE: 'Done', SKIPPED: 'Skipped', FAILED: 'Failed', SCHEDULED: 'Scheduled',
  SUBMITTED: 'Submitted', REIMBURSED: 'Reimbursed', RECEIVED: 'Received', REQUESTED: 'Requested', REVOKED: 'Revoked',
  IN_STOCK: 'In stock', SHIPPING: 'Shipping', ASSIGNED: 'Assigned', RETURN_PENDING: 'Return due', RETIRED: 'Retired',
  LAPTOP: 'Laptop', MONITOR: 'Monitor', PHONE: 'Phone',
  HR: 'HR', FINANCE: 'Finance', IT: 'IT', AUTO: 'Automatic', APPROVAL: 'Approval', TASK: 'Task',
  OFFBOARDING: 'Offboarding', ROLE_CHANGE: 'Role change', PAY_CHANGE: 'Pay change', EXPENSE: 'Expense',
  ACCESS_REQUEST: 'Access request', VENDOR_BANK_CHANGE: 'Vendor bank change', BILL_PAYMENT: 'Bill payment',
  VERIFIED: 'Verified', CONNECTED: 'Connected', NOT_CONNECTED: 'Not connected', UNVERIFIED: 'Not verified', OVER: 'Over budget', UNDER: 'On track',
}
export const label = (v: string) => LABELS[v] ?? v

const TONES: Record<string, string> = {
  ACTIVE: 'ok', APPROVED: 'ok', PAID: 'ok', ONBOARDING: 'info', OPEN: 'info',
  PENDING: 'warn', DUE: 'warn', REJECTED: 'bad', OVERDUE: 'bad',
  RUNNING: 'info', COMPLETED: 'ok', DECLINED: 'bad', CANCELLED: '', WAITING: 'warn', DONE: 'ok', FAILED: 'bad', SCHEDULED: 'info',
  SUBMITTED: 'warn', REIMBURSED: 'ok', RECEIVED: 'warn', REQUESTED: 'warn', REVOKED: '',
  IN_STOCK: 'info', SHIPPING: 'warn', ASSIGNED: 'ok', RETURN_PENDING: 'warn',
  VERIFIED: 'ok', CONNECTED: 'ok', NOT_CONNECTED: 'warn', UNVERIFIED: 'bad', OVER: 'bad', UNDER: 'ok',
}
export const tone = (v: string) => TONES[v] ?? ''
