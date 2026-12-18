import type { Area, Employee, StepMode, WorkflowKind, WorkflowRun } from '@prisma/client'
import type { Actor } from '@/lib/audit'
import type { Permission } from '@/lib/permissions'

// Workflow data is whatever the event put in; each definition knows its own shape.
export type Data = Record<string, any>

export type RunCtx = { run: WorkflowRun; data: Data; employee: Employee | null; actor: Actor }
type View = { data: Data; employee: Employee | null }

/**
 * What an automatic step returns: nothing or a note when it's done, `wait` to
 * hand it to a person with that explanation, `skip` to skip later steps.
 */
export type AutoResult = void | string | { note?: string; wait?: string; skip?: string[] }

export type StepDef = {
  key: string
  title: string | ((v: View) => string)
  area: Area
  mode: StepMode
  /** Steps this one waits for. Default: the step before it. `[]` starts straight away. */
  after?: string[]
  /** Who can act on it. Defaults by area for automatic steps that end up waiting. */
  approver?: Permission | 'manager'
  fourEyes?: boolean
  /** Automatic steps wait until this date; for people it's the due date. */
  due?: (v: View) => Date | null
  run?: (ctx: RunCtx) => Promise<AutoResult>
  /** Runs when a person approves or completes the step. Throw StepError to refuse. */
  onDone?: (ctx: RunCtx) => Promise<string | void>
}

export type WorkflowDef = {
  kind: WorkflowKind
  area: Area
  label: string
  title: (v: View) => string
  steps: StepDef[]
  onDecline?: (ctx: RunCtx) => Promise<void>
}

/** A refusal the person should see (e.g. "the vendor's bank details still aren't verified"). */
export class StepError extends Error {}
