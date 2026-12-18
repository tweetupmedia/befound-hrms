import Link from 'next/link'
import { notFound } from 'next/navigation'
import { Icon } from '@/components/icon'
import { Tag } from '@/components/tag'
import { ActionForm } from '@/components/action-form'
import { StepList } from '@/components/workflow-steps'
import { requireUser } from '@/lib/auth'
import { db } from '@/lib/db'
import { fmtDate } from '@/lib/dates'
import { has } from '@/lib/permissions'
import { canAct } from '@/lib/workflow/engine'
import { DEFINITIONS } from '@/lib/workflow/definitions'
import { cancelWorkflow } from '../../ops-actions'

export default async function Workflow({ params }: { params: Promise<{ id: string }> }) {
  const me = await requireUser()
  const { id } = await params
  const run = await db.workflowRun.findUnique({
    where: { id },
    include: { steps: { orderBy: { position: 'asc' } }, employee: { select: { id: true, name: true, managerId: true } } },
  })
  if (!run) notFound()
  const mine = run.employeeId === me.employeeId || run.startedById === me.id
  const actionable = new Set<string>()
  for (const s of run.steps) if ((await canAct(me, s, run)).ok) actionable.add(s.id)
  if (!has(me, 'workflows.view') && !mine && !actionable.size) notFound()
  const history = await db.auditEvent.findMany({ where: { entityType: 'WorkflowRun', entityId: id }, orderBy: { at: 'asc' } })

  return (
    <>
      <Link className="back" href="/workflows"><Icon name="left" size={16} />Workflows</Link>
      <div className="head">
        <div>
          <h1>{run.title}</h1>
          <p className="muted" style={{ margin: 0 }}>
            {DEFINITIONS[run.kind]?.label} · started {fmtDate(run.createdAt)} by {run.startedBy}
            {run.employee ? <> · <Link href={`/people/${run.employee.id}`}>{run.employee.name}</Link></> : null}
          </p>
        </div>
        <div className="r"><Tag v={run.status} /></div>
      </div>
      <div className="grid">
        <section className="card">
          <div className="t"><h2>Steps</h2></div>
          <StepList steps={run.steps} actionable={actionable} />
          {run.status === 'RUNNING' && has(me, 'access.manage') ? (
            <details className="cancel">
              <summary>Cancel this workflow</summary>
              <ActionForm action={cancelWorkflow} submit="Cancel workflow" small inline>
                <input type="hidden" name="runId" value={run.id} />
                <input name="reason" placeholder="Reason" maxLength={200} aria-label="Reason" />
              </ActionForm>
            </details>
          ) : null}
        </section>
        <section className="card">
          <div className="t"><h2>History</h2></div>
          {history.map((h) => (
            <div className="row" key={h.id}>
              <div className="grow"><p>{h.summary}</p><small>{h.actorName} · {h.at.toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'UTC' })} UTC</small></div>
            </div>
          ))}
        </section>
      </div>
    </>
  )
}
