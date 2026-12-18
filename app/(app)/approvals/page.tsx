import Link from 'next/link'
import { Tag } from '@/components/tag'
import { StepActions } from '@/components/action-form'
import { requireUser } from '@/lib/auth'
import { fmtDate, todayUtc } from '@/lib/dates'
import { label } from '@/lib/format'
import { inboxFor, sweepDue } from '@/lib/workflow/engine'
import { actorOf } from '@/lib/audit'
import { stepAction } from '../ops-actions'

export const metadata = { title: 'Approvals' }
export const dynamic = 'force-dynamic'

export default async function Approvals() {
  const me = await requireUser()
  await sweepDue(actorOf(me))
  const items = await inboxFor(me)
  const today = todayUtc()
  const count = (a: string) => items.filter((s) => s.area === a).length
  return (
    <>
      <div className="head"><h1>Approvals and tasks</h1></div>
      <p className="muted" style={{ marginTop: -10 }}>Everything across HR, finance and IT that is waiting on you. Automatic steps run by themselves; these are the ones that need a person.</p>
      <div className="stats">
        <div className="kpi"><b>{items.length}</b><span>Waiting on you</span></div>
        <div className="kpi"><b>{count('HR')}</b><span>HR</span></div>
        <div className="kpi"><b>{count('FINANCE')}</b><span>Finance</span></div>
        <div className="kpi"><b>{count('IT')}</b><span>IT</span></div>
      </div>
      <div className="card">
        {items.length ? items.map((s) => (
          <div className="row inbox" key={s.id}>
            <div className="grow">
              <p>{s.title}</p>
              <small>
                <span className={`area a-${s.area.toLowerCase()}`}>{label(s.area)}</span> · <Link href={`/workflows/${s.runId}`}>{s.run.title}</Link>
                {s.dueDate ? <> · {s.dueDate < today ? <b className="late">overdue since {fmtDate(s.dueDate)}</b> : `due ${fmtDate(s.dueDate)}`}</> : null}
              </small>
              {s.note ? <small className="st-note">{s.note}</small> : null}
              <StepActions action={stepAction} stepId={s.id} mode={s.mode} status={s.status} />
            </div>
            <Tag v={s.status === 'FAILED' ? 'FAILED' : s.mode === 'APPROVAL' ? 'PENDING' : 'WAITING'} />
          </div>
        )) : (
          <div className="empty"><b>Nothing waiting on you</b><span>New hires, leavers, expenses, bills and access requests will show up here when they need you.</span></div>
        )}
      </div>
    </>
  )
}
