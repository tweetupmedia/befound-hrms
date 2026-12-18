import type { Role } from '@prisma/client'
import type { IconName } from './icon'
import type { Permission } from '@/lib/permissions'

export type NavLink = { href: string; label: string; min?: Role; cap?: Permission }
export type NavGroup = { label: string; icon: IconName; href?: string; min?: Role; cap?: Permission; kids?: NavLink[] }

export const NAV: NavGroup[] = [
  { label: 'Home', icon: 'home', href: '/' },
  { label: 'HR director', icon: 'chat', href: '/assistant' },
  { label: 'Approvals', icon: 'check', href: '/approvals' },
  { label: 'Workflows', icon: 'flow', href: '/workflows', min: 'MANAGER' },
  {
    label: 'People', icon: 'people', kids: [
      { href: '/people', label: 'Directory' },
      { href: '/org-chart', label: 'Org chart' },
      { href: '/time-off', label: 'Time off' },
      { href: '/documents', label: 'Documents' },
      { href: '/m/scheduling', label: 'Work scheduling' },
      { href: '/m/benefits', label: 'Benefits' },
      { href: '/m/immigration', label: 'Immigration & visas' },
      { href: '/m/speak-up', label: 'Speak-up channel' },
    ],
  },
  {
    label: 'Hiring', icon: 'brief', min: 'MANAGER', kids: [
      { href: '/m/ats', label: 'Applicant tracking' },
      { href: '/m/talent', label: 'Talent pool' },
      { href: '/m/background-checks', label: 'Background checks' },
    ],
  },
  {
    label: 'Payroll', icon: 'pay', cap: 'finance.pay', kids: [
      { href: '/payroll', label: 'Payroll cycles' },
      { href: '/m/tax-documents', label: 'Tax documents' },
      { href: '/m/payroll-reports', label: 'Payroll reports' },
    ],
  },
  {
    label: 'Finance', icon: 'fin', kids: [
      { href: '/finance/expenses', label: 'Expenses' },
      { href: '/finance/bills', label: 'Bills and vendors', cap: 'finance.view' },
      { href: '/invoices', label: 'Invoices', cap: 'finance.pay' },
      { href: '/finance/budgets', label: 'Budgets', cap: 'finance.view' },
      { href: '/finance/ledger', label: 'General ledger', cap: 'finance.view' },
    ],
  },
  { label: 'Engage', icon: 'heart', href: '/m/engage' },
  {
    label: 'Planning', icon: 'plan', min: 'MANAGER', kids: [
      { href: '/m/compensation', label: 'Compensation' },
      { href: '/m/workforce-planning', label: 'Workforce planning' },
    ],
  },
  {
    label: 'IT', icon: 'it', kids: [
      { href: '/it/apps', label: 'Apps and access' },
      { href: '/it/devices', label: 'Devices', cap: 'it.manage' },
    ],
  },
  {
    label: 'Analytics', icon: 'chart', min: 'MANAGER', kids: [
      { href: '/m/analytics', label: 'Analytics overview' },
      { href: '/m/reports', label: 'Reports' },
    ],
  },
  {
    label: 'Admin', icon: 'lock', kids: [
      { href: '/settings/access', label: 'Access and permissions', cap: 'access.manage' },
      { href: '/settings/integrations', label: 'Integrations', cap: 'access.manage' },
      { href: '/audit', label: 'Audit log', cap: 'audit.view' },
    ],
  },
]

export const MODULE_NAMES: Record<string, string> = Object.fromEntries(
  NAV.flatMap((g) => [...(g.href ? [[g.href, g.label]] : []), ...(g.kids ?? []).map((k) => [k.href, k.label])]),
)
