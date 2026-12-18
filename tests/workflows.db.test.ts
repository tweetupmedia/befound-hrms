/**
 * End-to-end checks of the workflow engine against a real database (CI runs
 * Postgres). Skipped when DATABASE_URL isn't set. Creates its own records and
 * removes them afterwards.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { db } from '../lib/db'
import { emit } from '../lib/events'
import { actOnStep, sweepDue, type User } from '../lib/workflow/engine'
import { toDateOnly, todayUtc } from '../lib/dates'

const run = describe.skipIf(!process.env.DATABASE_URL)
const tag = `t${Date.now()}`
const email = (k: string) => `${k}.${tag}@test.example`

let hr: User, fin: User, fin2: User, it_: User
const ids: Record<string, string> = {}

async function steps(runId: string) {
  const s = await db.workflowStep.findMany({ where: { runId }, orderBy: { position: 'asc' } })
  return Object.fromEntries(s.map((x) => [x.key, x]))
}
async function act(runId: string, key: string, u: User, d: 'approve' | 'complete' | 'decline' | 'run' = 'approve') {
  const s = (await steps(runId))[key]
  return actOnStep(s.id, d, u)
}

run('workflows (database)', () => {
  beforeAll(async () => {
    const mk = async (k: string, dept: string, extra: object = {}) =>
      (await db.employee.create({ data: { name: `${k} ${tag}`, email: email(k), title: 'Tester', department: dept, country: 'Germany', hireType: 'EOR', status: 'ACTIVE', startDate: new Date('2025-01-01'), ...extra } })).id
    ids.mgr = await mk('mgr', `Dept${tag}`)
    ids.emp = await mk('emp', `Dept${tag}`, { managerId: ids.mgr, salaryAmount: 5000, salaryCurrency: 'EUR' })
    const user = async (k: string, role: 'ADMIN' | 'MANAGER' | 'EMPLOYEE', grants: string[], employeeId?: string) => {
      const u = await db.user.create({ data: { email: email(`u${k}`), name: `User ${k}`, role, grants, passwordHash: 'x', employeeId } })
      return { id: u.id, name: u.name, role: u.role, grants: u.grants, employeeId: u.employeeId } as User
    }
    hr = await user('hr', 'MANAGER', ['people.offboard'], ids.mgr)
    fin = await user('fin', 'MANAGER', ['finance.approve', 'finance.pay'])
    fin2 = await user('fin2', 'MANAGER', ['finance.approve', 'finance.pay'])
    it_ = await user('it', 'MANAGER', ['it.manage', 'it.approve'])
    ids.app = (await db.softwareApp.create({ data: { name: `Chat ${tag}`, category: 'Chat', defaultFor: [`Dept${tag}`] } })).id
    ids.secret = (await db.softwareApp.create({ data: { name: `Admin ${tag}`, category: 'Infra', defaultFor: [], sensitive: true } })).id
    ids.laptop = (await db.asset.create({ data: { tag: `LT-${tag}`, kind: 'LAPTOP', model: 'Test laptop', status: 'IN_STOCK', createdAt: new Date('2000-01-01') } })).id
  })

  afterAll(async () => {
    const people = [ids.emp, ids.mgr, ids.hire].filter(Boolean)
    const runWhere = { OR: [{ employeeId: { in: people } }, { subjectId: { in: [ids.vendor, ids.bill, ids.claim, ids.app, ids.secret].filter(Boolean) } }] }
    const runIds = (await db.workflowRun.findMany({ where: runWhere, select: { id: true } })).map((r) => r.id)
    await db.auditEvent.deleteMany({ where: { entityId: { in: runIds } } })
    await db.workflowRun.deleteMany({ where: runWhere })
    await db.auditEvent.deleteMany({ where: { OR: [{ entityId: { in: [...people, ids.vendor, ids.bill, ids.claim, ids.app, ids.secret].filter(Boolean) } }, { actorName: { startsWith: 'User ' } }] } })
    await db.user.deleteMany({ where: { email: { endsWith: `${tag}@test.example` } } })
    await db.asset.deleteMany({ where: { tag: `LT-${tag}` } })
    await db.ledgerEntry.deleteMany({ where: { sourceId: ids.bill ?? '-' } })
    if (ids.vendor) await db.vendor.delete({ where: { id: ids.vendor } })
    await db.softwareApp.deleteMany({ where: { id: { in: [ids.app, ids.secret] } } })
    await db.employee.deleteMany({ where: { id: { in: people } } })
    await db.$disconnect()
  })

  it('onboards a hire across HR, finance and IT', async () => {
    const start = new Date(todayUtc().getTime() + 10 * 86_400_000)
    ids.hire = (await db.employee.create({ data: { name: `Hire ${tag}`, email: email('hire'), title: 'Engineer', department: `Dept${tag}`, country: 'Spain', hireType: 'EOR', status: 'INVITED', startDate: start, managerId: ids.mgr, salaryAmount: 4000, salaryCurrency: 'EUR' } })).id
    const r = (await emit({ type: 'employee.hired', employeeId: ids.hire }, { id: hr.id, name: hr.name }))!
    let s = await steps(r.id)
    expect(s.record.status).toBe('DONE')
    expect(s.accounts.status).toBe('DONE')
    expect(s.laptop.note).toContain(`LT-${tag}`)
    expect(s.payroll.status).toBe('WAITING')
    expect((await db.employee.findUnique({ where: { id: ids.hire } }))!.status).toBe('ONBOARDING')
    expect(await db.appAccess.count({ where: { employeeId: ids.hire, appId: ids.app, status: 'ACTIVE' } })).toBe(1)

    // HR can't approve pay; finance can.
    expect(await act(r.id, 'payroll', hr)).toHaveProperty('error')
    expect(await act(r.id, 'payroll', fin)).toEqual({ ok: true })
    // E-signature isn't configured in tests: the send step waits with a setup notice and HR confirms by hand.
    expect((await steps(r.id)).contract_send.note).toMatch(/Dropbox Sign isn’t connected/)
    expect(await act(r.id, 'contract_send', hr, 'complete')).toEqual({ ok: true })
    expect(await act(r.id, 'contract', hr, 'complete')).toEqual({ ok: true })
    expect(await act(r.id, 'welcome', hr, 'complete')).toEqual({ ok: true })
    expect(await act(r.id, 'ship', it_, 'complete')).toEqual({ ok: true })
    s = await steps(r.id)
    expect(s.payroll_add.status).toBe('DONE')
    expect(s.activate.status).toBe('WAITING') // scheduled for the start date
    expect(s.activate.note).toMatch(/^Scheduled/)
    expect((await db.asset.findUnique({ where: { id: ids.laptop } }))!.status).toBe('ASSIGNED')
    // Run the scheduled step now, as IT/HR could.
    expect(await act(r.id, 'activate', hr, 'run')).toEqual({ ok: true })
    expect((await db.workflowRun.findUnique({ where: { id: r.id } }))!.status).toBe('COMPLETED')
    expect((await db.employee.findUnique({ where: { id: ids.hire } }))!.status).toBe('ACTIVE')
  })

  it('offboards: revokes access on the last day and collects equipment', async () => {
    const login = await db.user.create({ data: { email: email('hirelogin'), name: 'User hire', passwordHash: 'x', employeeId: ids.hire } })
    const r = (await emit({ type: 'employee.leaving', employeeId: ids.hire, lastDay: toDateOnly(todayUtc()), reason: 'Test' }, { id: hr.id, name: hr.name }))!
    await sweepDue()
    let s = await steps(r.id)
    expect(s.access.status).toBe('DONE')
    expect((await db.user.findUnique({ where: { id: login.id } }))!.disabled).toBe(true)
    expect(await db.appAccess.count({ where: { employeeId: ids.hire, status: 'ACTIVE' } })).toBe(0)
    expect((await db.asset.findUnique({ where: { id: ids.laptop } }))!.status).toBe('RETURN_PENDING')
    await act(r.id, 'final_pay', fin)
    await act(r.id, 'exit', hr, 'complete')
    await act(r.id, 'returned', it_, 'complete')
    s = await steps(r.id)
    expect(s.close.status).toBe('DONE')
    expect((await db.employee.findUnique({ where: { id: ids.hire } }))!.status).toBe('OFFBOARDED')
    expect((await db.asset.findUnique({ where: { id: ids.laptop } }))!).toMatchObject({ status: 'IN_STOCK', employeeId: null })
  })

  it('routes expenses to the manager and stops people approving their own', async () => {
    const empUser = await db.user.create({ data: { email: email('empuser'), name: 'User emp', passwordHash: 'x', employeeId: ids.emp, grants: ['finance.approve'] } })
    const me: User = { id: empUser.id, name: empUser.name, role: 'EMPLOYEE', grants: empUser.grants, employeeId: ids.emp }
    const c = await db.expenseClaim.create({ data: { employeeId: ids.emp, category: 'Meals', description: 'Lunch', amount: 40, currency: 'USD', amountUsd: 40, spentOn: todayUtc() } })
    ids.claim = c.id
    const r = (await emit({ type: 'expense.submitted', claimId: c.id }, { id: me.id, name: me.name }))!
    expect((await steps(r.id)).finance.status).toBe('SKIPPED')
    expect(await act(r.id, 'manager', me)).toEqual({ error: 'You can’t approve your own request.' })
    expect(await act(r.id, 'manager', hr)).toEqual({ ok: true }) // hr's user is the employee's manager
    expect((await db.expenseClaim.findUnique({ where: { id: c.id } }))!.status).toBe('APPROVED')
  })

  it('holds vendor payments until a second person verifies bank details', async () => {
    const v = await db.vendor.create({ data: { name: `Vendor ${tag}`, account: 'Professional services', bankLast4: '1111', bankVerified: true } })
    ids.vendor = v.id
    const bank = (await emit({ type: 'vendor.bank_change_requested', vendorId: v.id, last4: '2222' }, { id: fin.id, name: fin.name }))!
    const b = await db.bill.create({ data: { vendorId: v.id, number: `B-${tag}`, description: 'Advice', amountUsd: 500, dueDate: todayUtc() } })
    ids.bill = b.id
    const pay = (await emit({ type: 'bill.received', billId: b.id }, { id: fin.id, name: fin.name }))!
    expect((await steps(pay.id)).check.status).toBe('WAITING') // vendor unverified

    expect(await act(bank.id, 'callback', fin, 'approve')).toHaveProperty('error') // a task is completed, not approved
    await act(bank.id, 'callback', fin, 'complete')
    expect(await act(bank.id, 'approve', fin)).toEqual({ error: 'You started this, so someone else has to approve it.' })
    expect(await act(bank.id, 'approve', fin2)).toEqual({ ok: true })
    expect((await db.vendor.findUnique({ where: { id: v.id } }))!).toMatchObject({ bankLast4: '2222', bankVerified: true })

    expect(await act(pay.id, 'check', fin, 'run')).toEqual({ ok: true })
    expect(await act(pay.id, 'approve', fin)).toEqual({ ok: true })
    expect(await act(pay.id, 'release', fin)).toHaveProperty('error') // four eyes: fin started it
    // Two clicks at once release the payment only once.
    const both = await Promise.all([act(pay.id, 'release', fin2), act(pay.id, 'release', fin2)])
    expect(both.filter((r) => 'ok' in r)).toHaveLength(1)
    expect((await db.bill.findUnique({ where: { id: b.id } }))!.status).toBe('PAID')
    expect(await db.ledgerEntry.count({ where: { sourceId: b.id } })).toBe(1)
  })

  it('grants standard apps straight away and sends sensitive ones for approval', async () => {
    const empUser: User = { id: 'x', name: 'User emp2', role: 'EMPLOYEE', grants: [], employeeId: ids.emp }
    await db.appAccess.deleteMany({ where: { employeeId: ids.emp } })
    const std = (await emit({ type: 'access.requested', employeeId: ids.emp, appId: ids.app }, empUser))!
    expect((await db.workflowRun.findUnique({ where: { id: std.id } }))!.status).toBe('COMPLETED')
    const sens = (await emit({ type: 'access.requested', employeeId: ids.emp, appId: ids.secret }, empUser))!
    expect((await steps(sens.id)).approve.status).toBe('WAITING')
    expect(await act(sens.id, 'approve', fin)).toHaveProperty('error')
    expect(await act(sens.id, 'approve', it_, 'decline')).toEqual({ ok: true })
    expect(await db.appAccess.count({ where: { employeeId: ids.emp, appId: ids.secret } })).toBe(0)
  })
})

run('payroll release (database)', () => {
  it('needs a second person and books the ledger once', async () => {
    const { approvePayrollCycle, releasePayrollCycle } = await import('../lib/payroll')
    const period = `2099-${tag}`
    const c = await db.payrollCycle.create({ data: { period, cutoffDate: new Date('2099-01-20'), payDate: new Date('2099-01-28'), headcount: 0, totalUsd: 0 } })
    const mk = async (k: string) => {
      const u = await db.user.create({ data: { email: email(`p${k}`), name: `User p${k}`, role: 'MANAGER', grants: ['finance.pay'], passwordHash: 'x' } })
      return { id: u.id, name: u.name, role: u.role, grants: u.grants, employeeId: null } as User
    }
    const a = await mk('a'), b = await mk('b')
    try {
      // recomputeOpenPayroll only touches the earliest open cycle, which is never this far-future one.
      expect(await approvePayrollCycle(c.id, a)).toEqual({ ok: 'Approved.' })
      expect(await releasePayrollCycle(c.id, a)).toEqual({ error: 'You approved this payroll, so someone else has to release it.' })
      const both = await Promise.all([releasePayrollCycle(c.id, b), releasePayrollCycle(c.id, b)])
      expect(both.filter((r) => 'ok' in r)).toHaveLength(1)
      expect((await db.payrollCycle.findUnique({ where: { id: c.id } }))!.status).toBe('PAID')
    } finally {
      await db.ledgerEntry.deleteMany({ where: { sourceId: c.id } })
      await db.auditEvent.deleteMany({ where: { entityId: c.id } })
      await db.payrollCycle.delete({ where: { id: c.id } })
      await db.user.deleteMany({ where: { id: { in: [a.id, b.id] } } })
    }
  })
})

run('permission changes and sign-in limits (database)', () => {
  it('needs a second admin to give more access', async () => {
    const mk = async (k: string, grants: string[]) => {
      const u = await db.user.create({ data: { email: email(`a${k}`), name: `User a${k}`, role: 'EMPLOYEE', grants, passwordHash: 'x' } })
      return { id: u.id, name: u.name, role: u.role, grants: u.grants, employeeId: null } as User
    }
    const a = await mk('1', ['access.manage']), b = await mk('2', ['access.manage']), target = await mk('3', [])
    const r = (await emit({ type: 'user.access_change_requested', userId: target.id, role: 'EMPLOYEE', grants: ['finance.pay'], disabled: false, summary: 'adds finance.pay' }, a))!
    try {
      const s = await db.workflowStep.findUniqueOrThrow({ where: { runId_key: { runId: r.id, key: 'approve' } } })
      expect(await actOnStep(s.id, 'approve', a)).toEqual({ error: 'You started this, so someone else has to approve it.' })
      expect(await actOnStep(s.id, 'approve', { ...target, grants: ['access.manage'] })).toEqual({ error: 'You can’t approve your own request.' })
      expect(await actOnStep(s.id, 'approve', b)).toEqual({ ok: true })
      expect((await db.user.findUniqueOrThrow({ where: { id: target.id } })).grants).toEqual(['finance.pay'])
    } finally {
      await db.auditEvent.deleteMany({ where: { entityId: { in: [r.id, target.id] } } })
      await db.workflowRun.delete({ where: { id: r.id } })
    }
  })

  it('locks sign-in after five wrong passwords and resets on success', async () => {
    const { lockedFor, recordAttempt } = await import('../lib/login-limit')
    const who = email('login'), ip = `ip-${tag}`
    try {
      for (let i = 0; i < 4; i++) await recordAttempt(who, ip, false)
      expect(await lockedFor(who, ip)).toBe(0)
      await recordAttempt(who, ip, false)
      expect(await lockedFor(who, ip)).toBeGreaterThan(0)
      expect(await lockedFor(email('other'), `ip2-${tag}`)).toBe(0)
      await db.loginAttempt.deleteMany({ where: { email: who } })
      for (let i = 0; i < 3; i++) await recordAttempt(who, ip, false)
      await recordAttempt(who, ip, true)
      for (let i = 0; i < 3; i++) await recordAttempt(who, ip, false)
      expect(await lockedFor(who, ip)).toBe(0) // count restarts after a correct password
    } finally {
      await db.loginAttempt.deleteMany({ where: { email: who } })
      await db.auditEvent.deleteMany({ where: { entityId: who } })
    }
  })
})
