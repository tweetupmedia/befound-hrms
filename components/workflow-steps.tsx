import type { WorkflowStep } from '@prisma/client'
import { Tag } from './tag'
import { StepActions } from './action-form'
import { fmtDate } from '@/lib/dates'
import { label } from '@/lib/format'
import { stepAction } from '@/app/(app)/ops-actions'

export const isScheduled = (s: Pick<WorkflowStep, 'mode' | 'status' | 'note'>) => s.mode === 'AUTO' && s.status === 'WAITING' && Boolean(s.note?.startsWith('Scheduled'))

/** A workflow's steps as a timeline, with buttons on the ones this person can act on. */
export function StepList({ steps, actionable }: { steps: WorkflowStep[]; actionable: Set<string> }) {
  return (
    <ol className="steps">
      {steps.map((s) => {
        const status = isScheduled(s) ? 'SCHEDULED' : s.status
        return (
          <li key={s.id} className={`st ${s.status.toLowerCase()}`}>
            <span className="st-dot" aria-hidden="true" />
            <div className="grow">
              <p>{s.title}</p>
              <small>
                <span className={`area a-${s.area.toLowerCase()}`}>{label(s.area)}</span> · {label(s.mode)}
                {s.dueDate && !isScheduled(s) && (s.status === 'WAITING' || s.status === 'PENDING') ? ` · due ${fmtDate(s.dueDate)}` : ''}
                {s.decidedBy && s.decidedAt ? ` · ${s.decidedBy}, ${fmtDate(s.decidedAt)}` : ''}
              </small>
              {s.note ? <small className="st-note">{s.note}</small> : null}
              {actionable.has(s.id) ? <StepActions action={stepAction} stepId={s.id} mode={s.mode} status={s.status} scheduled={isScheduled(s)} /> : null}
            </div>
            <Tag v={status} />
          </li>
        )
      })}
    </ol>
  )
}
