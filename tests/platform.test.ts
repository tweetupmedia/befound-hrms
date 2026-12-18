import { describe, expect, it } from 'vitest'
import { isComplete, readySteps, resolveAfter, type StepState } from '../lib/workflow/plan'
import { has, permissionsOf } from '../lib/permissions'
import { expensePolicy, payrollTotals, toUsd } from '../lib/money'
import { DEFINITIONS } from '../lib/workflow/definitions'

const st = (key: string, status: StepState['status'], after: string[] = []): StepState => ({ key, status, after })

describe('workflow plan', () => {
  it('defaults each step to wait for the one before it', () => {
    const r = resolveAfter([{ key: 'a' }, { key: 'b' }, { key: 'c', after: [] }, { key: 'd', after: ['a', 'c'] }])
    expect(r.map((s) => s.after)).toEqual([[], ['a'], [], ['a', 'c']])
  })
  it('rejects unknown dependencies', () => {
    expect(() => resolveAfter([{ key: 'a', after: ['nope'] }])).toThrow(/unknown/)
  })
  it('starts steps whose dependencies are done or skipped', () => {
    const steps = [st('a', 'DONE'), st('b', 'PENDING', ['a']), st('c', 'PENDING', ['x']), st('x', 'WAITING'), st('d', 'PENDING', ['s']), st('s', 'SKIPPED')]
    expect(readySteps(steps)).toEqual(['b', 'd'])
  })
  it('never restarts a step that is waiting, failed or declined', () => {
    expect(readySteps([st('a', 'WAITING'), st('b', 'FAILED'), st('c', 'DECLINED')])).toEqual([])
  })
  it('is complete only when every step is done or skipped', () => {
    expect(isComplete([st('a', 'DONE'), st('b', 'SKIPPED')])).toBe(true)
    expect(isComplete([st('a', 'DONE'), st('b', 'WAITING')])).toBe(false)
    expect(isComplete([])).toBe(false)
  })
})

describe('workflow definitions', () => {
  it('have valid dependencies and an owner for every step a person acts on', () => {
    for (const def of Object.values(DEFINITIONS)) {
      expect(() => resolveAfter(def!.steps)).not.toThrow()
      for (const s of def!.steps) {
        if (s.mode !== 'AUTO') expect(s.approver, `${def!.kind}.${s.key}`).toBeTruthy()
        if (s.mode === 'AUTO') expect(s.run, `${def!.kind}.${s.key}`).toBeTypeOf('function')
      }
    }
  })
  it('keep a person on money, access and pay', () => {
    const approver = (kind: keyof typeof DEFINITIONS, key: string) => DEFINITIONS[kind]!.steps.find((s) => s.key === key)
    expect(approver('BILL_PAYMENT', 'release')).toMatchObject({ mode: 'APPROVAL', approver: 'finance.pay', fourEyes: true })
    expect(approver('PAY_CHANGE', 'approve')).toMatchObject({ mode: 'APPROVAL', fourEyes: true })
    expect(approver('VENDOR_BANK_CHANGE', 'approve')).toMatchObject({ mode: 'APPROVAL', fourEyes: true })
    expect(approver('ACCESS_REQUEST', 'approve')).toMatchObject({ mode: 'APPROVAL', approver: 'it.approve' })
    expect(approver('ONBOARDING', 'payroll')).toMatchObject({ mode: 'APPROVAL', approver: 'finance.approve' })
    expect(approver('OFFBOARDING', 'final_pay')).toMatchObject({ mode: 'APPROVAL' })
  })
  it('only reimburse an expense after the manager has approved it', () => {
    const queue = resolveAfter(DEFINITIONS.EXPENSE!.steps).find((s) => s.key === 'queue')!
    expect(queue.after).toContain('manager')
  })
})

describe('permissions', () => {
  it('give admins everything and employees nothing extra', () => {
    expect(has({ role: 'ADMIN' }, 'finance.pay')).toBe(true)
    expect(permissionsOf({ role: 'EMPLOYEE' }).size).toBe(0)
  })
  it('add grants on top of the role and ignore unknown ones', () => {
    const u = { role: 'MANAGER' as const, grants: ['finance.approve', 'made.up'] }
    expect(has(u, 'finance.approve')).toBe(true)
    expect(has(u, 'people.manage')).toBe(true)
    expect(has(u, 'finance.pay')).toBe(false)
    expect(permissionsOf(u).size).toBe(3)
  })
})

describe('money', () => {
  it('converts known currencies and refuses unknown ones', () => {
    expect(toUsd(100, 'EUR')).toBe(108)
    expect(toUsd(100, 'usd')).toBe(100)
    expect(toUsd(100, 'XYZ')).toBeNull()
  })
  it('counts only people paid in the cycle', () => {
    const pay = new Date('2027-01-28T00:00:00Z')
    const t = payrollTotals([
      { status: 'ACTIVE', startDate: new Date('2025-01-01'), salaryAmount: 1000, salaryCurrency: 'USD' },
      { status: 'ONBOARDING', startDate: new Date('2027-01-10'), salaryAmount: 1000, salaryCurrency: 'EUR' },
      { status: 'ONBOARDING', startDate: new Date('2027-02-10'), salaryAmount: 1000, salaryCurrency: 'USD' },
      { status: 'OFFBOARDED', startDate: new Date('2024-01-01'), salaryAmount: 1000, salaryCurrency: 'USD' },
      { status: 'ACTIVE', startDate: new Date('2025-01-01'), salaryAmount: null, salaryCurrency: null },
    ], pay, 50)
    expect(t).toMatchObject({ headcount: 2, salariesUsd: 2080, reimbursementsUsd: 50, totalUsd: 2130 })
  })
  it('flags expenses over the category limit', () => {
    expect(expensePolicy('Meals', 99).over).toBe(false)
    expect(expensePolicy('Meals', 180)).toEqual({ limit: 100, over: true })
    expect(expensePolicy('Unknown', 300).over).toBe(true)
  })
})
