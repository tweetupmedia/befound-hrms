import type { Role } from '@prisma/client'
import type { IconName } from './icon'

export type NavLink = { href: string; label: string; min?: Role }
export type NavGroup = { label: string; icon: IconName; href?: string; min?: Role; kids?: NavLink[] }

export const NAV: NavGroup[] = [
  { label: 'Home', icon: 'home', href: '/' },
  { label: 'HR director', icon: 'chat', href: '/assistant' },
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
    label: 'Payroll', icon: 'pay', min: 'ADMIN', kids: [
      { href: '/payroll', label: 'Payroll cycles' },
      { href: '/m/tax-documents', label: 'Tax documents' },
      { href: '/m/payroll-reports', label: 'Payroll reports' },
      { href: '/m/general-ledger', label: 'General ledger' },
    ],
  },
  {
    label: 'Finance', icon: 'fin', min: 'ADMIN', kids: [
      { href: '/invoices', label: 'Invoices' },
      { href: '/m/transactions', label: 'Transactions' },
      { href: '/m/balances', label: 'Balances' },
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
    label: 'IT', icon: 'it', min: 'ADMIN', kids: [
      { href: '/m/assets', label: 'Assets' },
      { href: '/m/device-shipments', label: 'Device shipments' },
      { href: '/m/software', label: 'Software management' },
    ],
  },
  {
    label: 'Analytics', icon: 'chart', min: 'MANAGER', kids: [
      { href: '/m/analytics', label: 'Analytics overview' },
      { href: '/m/reports', label: 'Reports' },
    ],
  },
]

export const MODULE_NAMES: Record<string, string> = Object.fromEntries(
  NAV.flatMap((g) => [...(g.href ? [[g.href, g.label]] : []), ...(g.kids ?? []).map((k) => [k.href, k.label])]),
)
