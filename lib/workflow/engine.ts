/**
 * The workflow engine. Every cross-team process (onboarding, offboarding, pay
 * changes, expenses, access requests, vendor bank changes, bill payments) is a
 * run of a definition in ./definitions.ts. Automatic steps run straight away;
 * approvals and tasks wait for a person with the right permission. Every step
 * outcome is written to the audit trail.
 */
import type { Area, Prisma, WorkflowKind, WorkflowRun, WorkflowStep } from '@prisma/client'
import { db } from '@/lib/db'
import { audit, SYSTEM, type Actor } from '@/lib/audit'
import { has, type Permission, type Principal } from '@/lib/permissions'
import { fmtDate, todayUtc } from '@/lib/dates'
import { DEFINITIONS } from './definitions'
import { isComplete, readySteps, resolveAfter } from './plan'
import { soloApprovalOn } from '@/lib/settings'
import { notifyStep } from '@/lib/notify'
import { StepError, type AutoResult, type Data, type RunCtx, type StepDef, type WorkflowDef } from './types'

export type User = Principal & { id: string; name: string }

const AREA_OWNER: Record<Area, Permission> = { HR: 'people.manage', FINANCE: 'finance.approve', IT: 'it.manage' }

export const definition = (kind: WorkflowKind): WorkflowDef => {
  const d = DEFINITIONS[kind]
  if (!d) throw new Error(`No workflow defined for ${kind}`)
  return d
}
const stepDef = (kind: WorkflowKind, key: string): StepDef | undefined => definition(kind).steps.find((s) => s.key === key)

async function ctxFor(run: WorkflowRun, actor: Actor): Promise<RunCtx> {
  const employee = run.employeeId ? await db.employee.findUnique({ where: { id: run.employeeId } }) : null
  return { run, data: (run.data ?? {}) as Data, employee, actor }
}

/* ---------------------------------------------------------------- start */

export async function startWorkflow(a: {
  kind: WorkflowKind; subjectType: string; subjectId: string; employeeId?: string | null; data?: Data; actor: Actor
}) {
  const def = definition(a.kind)
  const employee = a.employeeId ? await db.employee.findUnique({ where: { id: a.employeeId } }) : null
  const data = a.data ?? {}
  const view = { data, employee }
  const steps = resolveAfter(def.steps)
  const run = await db.workflowRun.create({
    data: {
      kind: a.kind, title: def.title(view), subjectType: a.subjectType, subjectId: a.subjectId,
      employeeId: a.employeeId ?? null, data: data as Prisma.InputJsonValue, startedBy: a.actor.name, startedById: a.actor.id,
      steps: {
        create: steps.map((s, i) => ({
          key: s.key, position: i, area: s.area, mode: s.mode, after: s.after,
          title: typeof s.title === 'function' ? s.title(view) : s.title,
          approver: s.approver ?? (s.mode === 'AUTO' ? AREA_OWNER[s.area] : null),
          fourEyes: Boolean(s.fourEyes), dueDate: s.due?.(view) ?? null,
        })),
      },
    },
  })
  await audit({ actor: a.actor, action: 'workflow.started', area: def.area, entityType: 'WorkflowRun', entityId: run.id, summary: `Started: ${run.title}` })
  await advance(run.id, a.actor)
  return run
}

/* -------------------------------------------------------------- advance */

function normalise(r: AutoResult): { note?: string; wait?: string; skip?: string[] } {
  if (!r) return {}
  return typeof r === 'string' ? { note: r } : r
}

async function runAuto(run: WorkflowRun, step: WorkflowStep, actor: Actor) {
  const def = stepDef(run.kind, step.key)
  const ctx = await ctxFor(run, actor)
  try {
    const r = normalise(await def?.run?.(ctx))
    if (r.wait) {
      await db.workflowStep.update({ where: { id: step.id }, data: { status: 'WAITING', note: r.wait } })
      return
    }
    await db.workflowStep.update({ where: { id: step.id }, data: { status: 'DONE', note: r.note ?? null, decidedBy: SYSTEM.name, decidedAt: new Date() } })
    if (r.skip?.length) {
      await db.workflowStep.updateMany({ where: { runId: run.id, key: { in: r.skip }, status: 'PENDING' }, data: { status: 'SKIPPED', note: 'Not needed' } })
    }
    await audit({ actor: SYSTEM, action: 'step.auto', area: step.area, entityType: 'WorkflowRun', entityId: run.id, summary: `${step.title}${r.note ? `: ${r.note}` : ''}`, data: { triggeredBy: actor.name } })
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e)
    await db.workflowStep.update({ where: { id: step.id }, data: { status: 'FAILED', note: msg.slice(0, 500) } })
    await audit({ actor: SYSTEM, action: 'step.failed', area: step.area, entityType: 'WorkflowRun', entityId: run.id, summary: `${step.title} failed: ${msg}` })
    await notifyStep(step.id, 'failed')
  }
}

/** Start every step that is ready, run the automatic ones, and close the run when all are done. */
export async function advance(runId: string, actor: Actor) {
  const today = todayUtc()
  for (let guard = 0; guard < 50; guard++) {
    const run = await db.workflowRun.findUniqueOrThrow({ where: { id: runId }, include: { steps: { orderBy: { position: 'asc' } } } })
    if (run.status !== 'RUNNING') return
    const ready = readySteps(run.steps)
    if (!ready.length) {
      if (isComplete(run.steps)) {
        await db.workflowRun.update({ where: { id: runId }, data: { status: 'COMPLETED', completedAt: new Date() } })
        await audit({ actor: SYSTEM, action: 'workflow.completed', area: definition(run.kind).area, entityType: 'WorkflowRun', entityId: runId, summary: `Completed: ${run.title}` })
      }
      return
    }
    for (const key of ready) {
      const step = run.steps.find((s) => s.key === key)!
      if (step.mode !== 'AUTO') {
        await db.workflowStep.update({ where: { id: step.id }, data: { status: 'WAITING' } })
        await notifyStep(step.id, 'waiting')
      } else if (step.dueDate && step.dueDate > today) {
        await db.workflowStep.update({ where: { id: step.id }, data: { status: 'WAITING', note: `Scheduled for ${fmtDate(step.dueDate)}` } })
      } else {
        await runAuto(run, step, actor)
      }
    }
  }
}

/** Run automatic steps whose scheduled date has arrived. Cheap; called on page loads. */
export async function sweepDue(actor: Actor = SYSTEM) {
  const due = await db.workflowStep.findMany({
    where: { mode: 'AUTO', status: 'WAITING', dueDate: { lte: todayUtc() }, note: { startsWith: 'Scheduled' }, run: { status: 'RUNNING' } },
    include: { run: true }, take: 20,
  })
  for (const s of due) {
    const claimed = await db.workflowStep.updateMany({ where: { id: s.id, status: 'WAITING' }, data: { status: 'PENDING' } })
    if (claimed.count) {
      await runAuto(s.run, s, actor)
      await advance(s.runId, actor)
    }
  }
  return due.length
}

/* ------------------------------------------------------------ permission */

export type CanAct = { ok: true; note?: string } | { ok: false; reason: string }

async function othersWith(p: Permission, notUserId: string) {
  const users = await db.user.findMany({ where: { disabled: false, NOT: { id: notUserId } }, select: { role: true, grants: true } })
  return users.filter((u) => has(u, p)).length
}

/** Can this person approve, complete or run this step? Applies role permissions, manager rules and four-eyes. */
export async function canAct(u: User, step: WorkflowStep, run: WorkflowRun & { employee?: { managerId: string | null } | null }): Promise<CanAct> {
  if (step.status !== 'WAITING' && step.status !== 'FAILED') return { ok: false, reason: 'This step isn’t waiting for anyone.' }
  if (run.status !== 'RUNNING') return { ok: false, reason: 'This workflow has finished.' }
  const approver = step.approver ?? AREA_OWNER[step.area]
  const managerId = run.employee !== undefined ? run.employee?.managerId : (run.employeeId ? (await db.employee.findUnique({ where: { id: run.employeeId } }))?.managerId : null)

  if (step.mode === 'APPROVAL' && ((run.employeeId && run.employeeId === u.employeeId) || (run.subjectType === 'User' && run.subjectId === u.id))) return { ok: false, reason: 'You can’t approve your own request.' }

  let perm: Permission
  if (approver === 'manager') {
    if (managerId && managerId === u.employeeId) return { ok: true }
    perm = 'finance.approve'
  } else {
    perm = approver as Permission
  }
  if (!has(u, perm)) return { ok: false, reason: approver === 'manager' ? 'Waiting for their manager or a finance approver.' : `Needs someone who can ${perm.replace('.', ' ')}.` }

  if (step.fourEyes && run.startedById === u.id) {
    if (await othersWith(perm, u.id)) return { ok: false, reason: 'You started this, so someone else has to approve it.' }
    // Nobody else can approve. The first extra admin has to be possible, so permission
    // changes go through; payments only when an admin turned on small-team approvals.
    if (run.kind === 'ACCESS_CHANGE') return { ok: true, note: 'Approved by the requester because no other admin exists yet.' }
    if (await soloApprovalOn()) return { ok: true, note: 'Approved by the requester under small-team approvals (no one else has this permission).' }
    return { ok: false, reason: `You started this and no one else can approve it. Give a second person “${perm}” under Admin › Access, or turn on small-team approvals there.` }
  }
  return { ok: true }
}

/* ------------------------------------------------------------------ act */

export type Decision = 'approve' | 'decline' | 'complete' | 'run' | 'retry'

export async function actOnStep(stepId: string, decision: Decision, u: User, comment?: string): Promise<{ ok: true } | { error: string }> {
  const step = await db.workflowStep.findUnique({ where: { id: stepId }, include: { run: { include: { employee: { select: { managerId: true } } } } } })
  if (!step) return { error: 'That step no longer exists.' }
  const { run } = step
  const check = await canAct(u, step, run)
  if (!check.ok) return { error: check.reason }
  const actor: Actor = { id: u.id, name: u.name }
  const def = stepDef(run.kind, step.key)
  const area = step.area
  const note = [comment?.trim(), check.note].filter(Boolean).join(' · ') || null

  if (decision === 'retry' || (decision === 'run' && step.mode === 'AUTO')) {
    const claimed = await db.workflowStep.updateMany({ where: { id: step.id, status: { in: ['FAILED', 'WAITING'] } }, data: { status: 'PENDING' } })
    if (!claimed.count) return { error: 'Someone else just acted on this step.' }
    await audit({ actor, action: 'step.retry', area, entityType: 'WorkflowRun', entityId: run.id, summary: `Ran again: ${step.title}` })
    await runAuto(run, { ...step, status: 'PENDING' }, actor)
    await advance(run.id, actor)
    return { ok: true }
  }

  if (step.status !== 'WAITING') return { error: 'This step isn’t waiting for a decision.' }
  if ((decision === 'approve' || decision === 'decline') && step.mode !== 'APPROVAL') return { error: 'Only approvals can be approved or declined.' }
  if (decision === 'complete' && step.mode === 'APPROVAL') return { error: 'Approve or decline this step instead.' }

  // A claim on the step while its side effects run (a payment, an account), so two
  // people clicking at once can't both trigger them. A claim older than two minutes is stale.
  const unclaimed = { OR: [{ decidedAt: null }, { decidedAt: { lt: new Date(Date.now() - 120_000) } }] }

  if (decision === 'decline') {
    const claimed = await db.workflowStep.updateMany({ where: { id: step.id, status: 'WAITING', ...unclaimed }, data: { status: 'DECLINED', decidedBy: u.name, decidedById: u.id, decidedAt: new Date(), note } })
    if (!claimed.count) return { error: 'Someone else just decided this.' }
    await db.workflowStep.updateMany({ where: { runId: run.id, status: { in: ['PENDING', 'WAITING', 'FAILED'] } }, data: { status: 'SKIPPED', note: 'Stopped: an approval was declined' } })
    await db.workflowRun.update({ where: { id: run.id }, data: { status: 'DECLINED', completedAt: new Date() } })
    await definition(run.kind).onDecline?.(await ctxFor(run, actor))
    await audit({ actor, action: 'step.declined', area, entityType: 'WorkflowRun', entityId: run.id, summary: `Declined: ${step.title}${comment ? ` (${comment})` : ''}` })
    return { ok: true }
  }

  // approve / complete / mark an automatic step done by hand
  const claimedAt = new Date()
  const claim = await db.workflowStep.updateMany({ where: { id: step.id, status: 'WAITING', ...unclaimed }, data: { decidedAt: claimedAt, decidedById: u.id } })
  if (!claim.count) return { error: 'Someone else is acting on this step right now.' }
  const release = () => db.workflowStep.updateMany({ where: { id: step.id, status: 'WAITING', decidedAt: claimedAt }, data: { decidedAt: null, decidedById: null } })
  let doneNote: string | void = undefined
  try {
    doneNote = await def?.onDone?.(await ctxFor(run, actor))
  } catch (e) {
    await release()
    if (e instanceof StepError) return { error: e.message }
    throw e
  }
  const claimed = await db.workflowStep.updateMany({
    where: { id: step.id, status: 'WAITING', decidedAt: claimedAt },
    data: { status: 'DONE', decidedBy: u.name, decidedById: u.id, decidedAt: new Date(), note: [doneNote, note].filter(Boolean).join(' · ') || step.note },
  })
  if (!claimed.count) return { error: 'Someone else just acted on this step.' }
  const verb = step.mode === 'APPROVAL' ? 'Approved' : 'Completed'
  await audit({ actor, action: step.mode === 'APPROVAL' ? 'step.approved' : 'step.completed', area, entityType: 'WorkflowRun', entityId: run.id, summary: `${verb}: ${step.title}${comment ? ` (${comment})` : ''}` })
  await advance(run.id, actor)
  return { ok: true }
}

export async function cancelRun(runId: string, u: User, reason?: string): Promise<{ ok: true } | { error: string }> {
  if (!has(u, 'access.manage')) return { error: 'Only admins can cancel a workflow.' }
  const run = await db.workflowRun.findUnique({ where: { id: runId } })
  if (!run || run.status !== 'RUNNING') return { error: 'That workflow isn’t running.' }
  const actor: Actor = { id: u.id, name: u.name }
  await db.workflowStep.updateMany({ where: { runId, status: { in: ['PENDING', 'WAITING', 'FAILED'] } }, data: { status: 'SKIPPED', note: 'Workflow cancelled' } })
  await db.workflowRun.update({ where: { id: runId }, data: { status: 'CANCELLED', completedAt: new Date() } })
  await definition(run.kind).onDecline?.(await ctxFor(run, actor))
  await audit({ actor, action: 'workflow.cancelled', area: definition(run.kind).area, entityType: 'WorkflowRun', entityId: runId, summary: `Cancelled: ${run.title}${reason ? ` (${reason})` : ''}` })
  return { ok: true }
}

/* ---------------------------------------------------------------- inbox */

/** Steps waiting on this person, newest first. */
export async function inboxFor(u: User, limit = 100) {
  const steps = await db.workflowStep.findMany({
    where: { status: { in: ['WAITING', 'FAILED'] }, run: { status: 'RUNNING' } },
    include: { run: { include: { employee: { select: { id: true, name: true, managerId: true } } } } },
    orderBy: [{ dueDate: { sort: 'asc', nulls: 'last' } }, { run: { createdAt: 'desc' } }],
    take: 300,
  })
  const out: (typeof steps[number] & { scheduled: boolean })[] = []
  for (const s of steps) {
    const scheduled = s.mode === 'AUTO' && s.status === 'WAITING' && Boolean(s.note?.startsWith('Scheduled'))
    if (scheduled) continue
    if ((await canAct(u, s, s.run)).ok) out.push({ ...s, scheduled })
    if (out.length >= limit) break
  }
  return out
}

/** Run a waiting automatic step now, on behalf of the system (a webhook, the daily run). */
export async function runStepNow(runId: string, key: string, actor: Actor = SYSTEM) {
  const step = await db.workflowStep.findUnique({ where: { runId_key: { runId, key } }, include: { run: true } })
  if (!step || step.mode !== 'AUTO' || step.status !== 'WAITING' || step.run.status !== 'RUNNING') return false
  const claimed = await db.workflowStep.updateMany({ where: { id: step.id, status: 'WAITING' }, data: { status: 'PENDING' } })
  if (!claimed.count) return false
  await runAuto(step.run, { ...step, status: 'PENDING' }, actor)
  await advance(runId, actor)
  return true
}

/** Re-check onboarding contracts still waiting for signatures (daily, in case a webhook was missed). */
export async function recheckContracts(actor: Actor = SYSTEM) {
  const waiting = await db.workflowStep.findMany({ where: { key: 'contract', mode: 'AUTO', status: 'WAITING', run: { kind: 'ONBOARDING', status: 'RUNNING' }, NOT: { note: { startsWith: 'Scheduled' } } }, select: { runId: true }, take: 50 })
  let n = 0
  for (const s of waiting) if (await runStepNow(s.runId, 'contract', actor)) n++
  return n
}
