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
}
export const label = (v: string) => LABELS[v] ?? v

const TONES: Record<string, string> = {
  ACTIVE: 'ok', APPROVED: 'ok', PAID: 'ok', ONBOARDING: 'info', OPEN: 'info',
  PENDING: 'warn', DUE: 'warn', REJECTED: 'bad', OVERDUE: 'bad',
}
export const tone = (v: string) => TONES[v] ?? ''
