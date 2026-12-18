import Link from 'next/link'
import type { Prisma, RunStatus, WorkflowKind } from '@prisma/client'
import { Tag } from '@/components/tag'
import { requireUser } from '@/lib/auth'
import { db } from '@/lib/db'
import { fmtDate } from '@/lib/dates'
import { label } from '@/lib/format'
import { has } from '@/lib/permissions'
import { DEFINITIONS } from '@/lib/workflow/definitions'

export const metadata = { title: 'Workflows' }
export const dynamic = 'force-dynamic'

const STATUSES: RunStatus[] = ['RUNNING', 'COMPLETED', 'DECLINED', 'CANCELLED']

export default async function Workflows({ searchParams }: { searchParams: Promise<{ status?: string; kind?: string }> }) {
  const me = await requireUser()
  const sp = await searchParams
  const status = STATUSES.find((s) => s === sp.status)
  const kind = (Object.keys(DEFINITIONS) as WorkflowKind[]).find((k) => k === sp.kind)
  const all = has(me, 'workflows.view')
  const where: Prisma.WorkflowRunWhereInput = {
    ...(status ? { status } : {}), ...(kind ? { kind } : {}),
    ...(all ? {} : { OR: [{ employeeId: me.employeeId ?? '-' }, { startedById: me.id }] }),
  }
  const [runs, counts] = await Promise.all([
    db.workflowRun.findMany({ where, include: { steps: { select: { status: true } } }, orderBy: { createdAt: 'desc' }, take: 200 }),
    db.workflowRun.groupBy({ by: ['status'], where: all ? {} : where, _count: true }),
  ])
  const n = (s: RunStatus) => counts.find((c) => c.status === s)?._count ?? 0
  return (
    <>
      <div className="head"><h1>Workflows</h1></div>
      <p className="muted" style={{ marginTop: -10 }}>Each hire, leaver, pay change, expense, bill and access request runs through one engine, so HR, finance and IT see the same steps.</p>
      <div className="stats">
        <div className="kpi"><b>{n('RUNNING')}</b><span>In progress</span></div>
        <div className="kpi"><b>{n('COMPLETED')}</b><span>Completed</span></div>
        <div className="kpi"><b>{n('DECLINED')}</b><span>Declined</span></div>
        <div className="kpi"><b>{n('CANCELLED')}</b><span>Cancelled</span></div>
      </div>
      <form className="filters">
        <select name="status" defaultValue={status ?? ''} aria-label="Status">
          <option value="">Any status</option>
          {STATUSES.map((s) => <option key={s} value={s}>{label(s)}</option>)}
        </select>
        <select name="kind" defaultValue={kind ?? ''} aria-label="Type">
          <option value="">Any type</option>
          {Object.values(DEFINITIONS).map((d) => <option key={d!.kind} value={d!.kind}>{d!.label}</option>)}
        </select>
        <button className="btn">Filter</button>
      </form>
      <div className="card scroll">
        <table className="stack">
          <thead><tr><th>Workflow</th><th>Type</th><th>Progress</th><th>Started</th><th>Status</th></tr></thead>
          <tbody>
            {runs.map((r) => {
              const done = r.steps.filter((s) => s.status === 'DONE' || s.status === 'SKIPPED').length
              return (
                <tr key={r.id}>
                  <td data-l="Workflow"><Link href={`/workflows/${r.id}`}><b>{r.title}</b></Link></td>
                  <td data-l="Type">{DEFINITIONS[r.kind]?.label ?? r.kind}</td>
                  <td data-l="Progress"><span className="bar" style={{ '--p': `${Math.round((done / Math.max(r.steps.length, 1)) * 100)}%` } as React.CSSProperties} /> {done}/{r.steps.length}</td>
                  <td data-l="Started">{fmtDate(r.createdAt)} · {r.startedBy}</td>
                  <td data-l="Status"><Tag v={r.status} /></td>
                </tr>
              )
            })}
          </tbody>
        </table>
        {runs.length ? null : <p className="muted">No workflows match.</p>}
      </div>
    </>
  )
}
