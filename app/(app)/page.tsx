import Link from 'next/link'
import { Icon } from '@/components/icon'
import { Tag } from '@/components/tag'
import { Who } from '@/components/avatar'
import { InfoArt, DeskArt } from '@/components/art'
import { can, requireUser } from '@/lib/auth'
import { db } from '@/lib/db'
import { fmtDate, todayUtc } from '@/lib/dates'
import { label, usd } from '@/lib/format'
import { decideLeave, dismissAnnouncement, toggleTask } from './actions'
import { inboxFor } from '@/lib/workflow/engine'

export const dynamic = 'force-dynamic'

export default async function Home({ searchParams }: { searchParams: Promise<{ tab?: string; denied?: string }> }) {
  const me = await requireUser()
  const { tab, denied } = await searchParams
  const today = todayUtc()
  const isMgr = can(me, 'MANAGER')
  const isAdmin = can(me, 'ADMIN')

  const [banner, invoices, cycle, pending, tasks, counts, myLeave] = await Promise.all([
    db.announcement.findFirst({ where: { active: true }, orderBy: { createdAt: 'desc' } }),
    isAdmin ? db.invoice.findMany({ where: { status: 'DUE' }, orderBy: { dueDate: 'asc' } }) : [],
    isAdmin ? db.payrollCycle.findFirst({ where: { status: { not: 'PAID' } }, orderBy: { period: 'asc' } }) : null,
    isMgr
      ? db.leaveRequest.findMany({
          where: { status: 'PENDING', ...(isAdmin ? {} : { employee: { managerId: me.employeeId ?? '-' } }) },
          include: { employee: true }, orderBy: { startDate: 'asc' }, take: 5,
        })
      : [],
    isMgr ? db.task.findMany({ orderBy: [{ done: 'asc' }, { dueDate: 'asc' }] }) : [],
    db.employee.groupBy({ by: ['status'], _count: true }),
    me.employeeId ? db.leaveRequest.findMany({ where: { employeeId: me.employeeId, endDate: { gte: today } }, orderBy: { startDate: 'asc' } }) : [],
  ])

  const waiting = (await inboxFor(me)).length
  const count = (s: string) => counts.find((c) => c.status === s)?._count ?? 0
  const openTasks = tasks.filter((t) => !t.done)
  const overdueTasks = openTasks.filter((t) => t.dueDate && t.dueDate < today).length
  const outstanding = invoices.reduce((a, i) => a + Number(i.amountUsd), 0)
  const overdueInv = invoices.filter((i) => i.dueDate < today).length
  const trackTab = tab === 'contracts' ? 'contracts' : 'onboarding'
  const docsByKind = trackTab === 'contracts' ? await db.document.count({ where: { kind: 'CONTRACT' } }) : 0

  const tiles: [number, string, string, string][] = trackTab === 'onboarding'
    ? [
        [overdueTasks, 'Tasks at risk or overdue', 'OVERDUE', '/'],
        [count('INVITED'), 'Pending invites', 'PENDING', '/people?status=INVITED'],
        [count('ONBOARDING'), 'Onboarding in progress', 'ONBOARDING', '/people?status=ONBOARDING'],
        [count('ACTIVE'), 'Active people', 'ACTIVE', '/people?status=ACTIVE'],
      ]
    : [
        [docsByKind, 'Contracts on file', 'OPEN', '/documents?kind=CONTRACT'],
        [count('INVITED') + count('ONBOARDING'), 'Waiting on a signature', 'PENDING', '/people?status=ONBOARDING'],
      ]

  return (
    <>
      <div className="head">
        <div>
          <h1>Hey, {me.name.split(' ')[0]}</h1>
          <p className="lede">{waiting ? <><Link href="/approvals">{waiting} {waiting === 1 ? 'thing is' : 'things are'} waiting on you</Link> across HR, finance and IT.</> : 'Nothing is waiting on you. Enjoy the quiet.'}</p>
        </div>
        <div className="r">
          {isMgr ? <Link className="btn" href="/people/new"><Icon name="plus" />Add a person</Link> : null}
          <Link className="btn p" href="/time-off#request"><Icon name="cal" />Request time off</Link>
        </div>
      </div>

      {denied ? <p className="err" style={{ marginBottom: 20 }}>You don’t have access to that page.</p> : null}

      {banner ? (
        <div className="banner">
          <InfoArt />
          <div><h3>{banner.title}</h3><p>{banner.body}</p></div>
          {isAdmin ? (
            <form action={dismissAnnouncement}>
              <input type="hidden" name="id" value={banner.id} />
              <button className="x" aria-label="Dismiss for everyone"><Icon name="x" /></button>
            </form>
          ) : null}
        </div>
      ) : null}

      <div className="grid">
        <div className="col">
          {isAdmin ? (
            <section className="card">
              <div className="t"><Link href="/invoices">Finance overview <Icon name="right" size={16} /></Link></div>
              <div className="fin">
                <div className="kpi"><b>{usd(outstanding)}</b><span>Outstanding</span></div>
                <div className="kpi"><b>{overdueInv}</b><span>Overdue invoices</span></div>
                <div className="kpi"><b>{cycle ? fmtDate(cycle.payDate, { year: false }) : '—'}</b><span>Next pay date</span></div>
              </div>
              {invoices.length ? invoices.map((i) => (
                <div className="row" key={i.id}>
                  <div className="grow"><p>{i.description}</p><small>{i.number} · due {fmtDate(i.dueDate)}</small></div>
                  <Tag v={i.dueDate < today ? 'OVERDUE' : 'DUE'} /><b>{usd(i.amountUsd)}</b>
                </div>
              )) : <p className="empty"><b>You’re all caught up</b></p>}
            </section>
          ) : null}

          {cycle ? (
            <section className="card">
              <div className="t"><Link href="/payroll">Payroll · {cycle.period} <Icon name="right" size={16} /></Link><span className="r"><Tag v={cycle.status} /></span></div>
              <p className="muted" style={{ margin: 0 }}>{cycle.headcount} people · {usd(cycle.totalUsd)} · cut-off {fmtDate(cycle.cutoffDate)} · pay date {fmtDate(cycle.payDate)}</p>
            </section>
          ) : null}

          {isMgr ? (
            <section className="card">
              <div className="t"><Link href="/time-off">Time off requests <Icon name="right" size={16} /></Link></div>
              {pending.length ? pending.map((l) => (
                <div className="row" key={l.id}>
                  <div className="grow"><Who name={l.employee.name} sub={`${label(l.kind)} · ${fmtDate(l.startDate)} – ${fmtDate(l.endDate)} · ${l.days}d`} href={`/people/${l.employeeId}`} /></div>
                  <form action={decideLeave} style={{ display: 'flex', gap: 6 }}>
                    <input type="hidden" name="id" value={l.id} />
                    <button className="btn s" name="status" value="REJECTED">Decline</button>
                    <button className="btn s p" name="status" value="APPROVED">Approve</button>
                  </form>
                </div>
              )) : <p className="muted" style={{ margin: 0 }}>No requests waiting.</p>}
            </section>
          ) : (
            <section className="card">
              <div className="t"><Link href="/time-off">Your upcoming time off <Icon name="right" size={16} /></Link></div>
              {myLeave.length ? myLeave.map((l) => (
                <div className="row" key={l.id}>
                  <div className="grow"><p>{label(l.kind)}</p><small>{fmtDate(l.startDate)} – {fmtDate(l.endDate)} · {l.days} working days</small></div>
                  <Tag v={l.status} />
                </div>
              )) : <p className="muted" style={{ margin: 0 }}>Nothing booked yet.</p>}
            </section>
          )}
        </div>

        <div className="col">
          {isMgr ? (
            <section className="card">
              <div className="t"><h2>Your tasks</h2><span className="r muted" style={{ fontSize: 13 }}>{openTasks.length} open</span></div>
              {openTasks.length ? openTasks.slice(0, 5).map((t) => (
                <div className={`row ${t.done ? 'done-t' : ''}`} key={t.id}>
                  <form action={toggleTask}>
                    <input type="hidden" name="id" value={t.id} />
                    <button className={`ck ${t.done ? 'done' : ''}`} aria-label={t.done ? 'Mark not done' : 'Mark done'}>{t.done ? <Icon name="check" size={14} /> : null}</button>
                  </form>
                  <div className="grow">
                    <p>{t.title}</p>
                    <small>{t.detail}{t.dueDate ? ` · ${t.dueDate < today && !t.done ? 'overdue since' : 'due'} ${fmtDate(t.dueDate, { year: false })}` : ''}</small>
                  </div>
                  <Link className="btn s" href={t.href}>Open</Link>
                </div>
              )) : (
                <div className="empty"><DeskArt /><b>That’s all for today</b><span>You’ve earned that coffee break.</span></div>
              )}
            </section>
          ) : null}

          <section className="card">
            <div className="t"><Link href="/people">People tracker <Icon name="right" size={16} /></Link></div>
            <div className="tabs">
              <Link className={`btn s ${trackTab === 'onboarding' ? 'p' : ''}`} href="/?tab=onboarding">Onboarding</Link>
              <Link className={`btn s ${trackTab === 'contracts' ? 'p' : ''}`} href="/?tab=contracts">Contracts</Link>
            </div>
            <div className="tiles">
              {tiles.map(([n, l, s, href]) => (
                <Link key={l} className="tile" href={href} style={{ textDecoration: 'none', color: 'inherit' }}>
                  <b>{n}</b><span>{l}</span><Tag v={s} />
                </Link>
              ))}
            </div>
          </section>

        </div>
      </div>
    </>
  )
}
