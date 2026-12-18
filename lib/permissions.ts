import type { Role } from '@prisma/client'

/**
 * One permission system for HR, finance and IT. A role gives a base set of
 * permissions; an admin can grant extra ones to a person (e.g. make a manager
 * the finance approver) from Admin › Access and permissions.
 */
export const PERMISSIONS = {
  'people.manage': 'Add and edit people',
  'people.offboard': 'Start offboarding',
  'pay.manage': 'See pay and propose pay changes',
  'finance.view': 'See bills, vendors, budgets and the ledger',
  'finance.approve': 'Approve expenses, bills, pay changes and vendor bank changes',
  'finance.pay': 'Approve payroll and release payments',
  'it.manage': 'Manage devices, apps and access',
  'it.approve': 'Approve sensitive app access',
  'workflows.view': 'See every workflow',
  'audit.view': 'Read the audit log',
  'access.manage': 'Change roles and permissions',
} as const

export type Permission = keyof typeof PERMISSIONS
export const ALL_PERMISSIONS = Object.keys(PERMISSIONS) as Permission[]

const ROLE_PERMISSIONS: Record<Role, Permission[]> = {
  EMPLOYEE: [],
  MANAGER: ['people.manage', 'workflows.view'],
  ADMIN: ALL_PERMISSIONS,
}

export type Principal = { id?: string; role: Role; grants?: string[] | null; employeeId?: string | null }

export const isPermission = (p: string): p is Permission => p in PERMISSIONS

export function permissionsOf(u: Principal): Set<Permission> {
  return new Set([...ROLE_PERMISSIONS[u.role], ...(u.grants ?? []).filter(isPermission)])
}

export const has = (u: Principal, p: Permission) => permissionsOf(u).has(p)
export const roleHas = (role: Role, p: Permission) => ROLE_PERMISSIONS[role].includes(p)
