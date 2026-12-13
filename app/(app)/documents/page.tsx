import type { DocumentKind } from '@prisma/client'
import { Icon } from '@/components/icon'
import { Tag } from '@/components/tag'
import { can, requireUser } from '@/lib/auth'
import { db } from '@/lib/db'
import { fmtDate } from '@/lib/dates'
import { UploadForm } from './upload-form'

export const metadata = { title: 'Documents' }
const KINDS: DocumentKind[] = ['CONTRACT', 'POLICY', 'PAYSLIP', 'TAX', 'OTHER']

export default async function Documents({ searchParams }: { searchParams: Promise<{ kind?: string }> }) {
  const me = await requireUser()
  const isMgr = can(me, 'MANAGER')
  const sp = await searchParams
  const kind = KINDS.find((k) => k === sp.kind)
  const docs = await db.document.findMany({
    where: { ...(kind ? { kind } : {}), ...(isMgr ? {} : { OR: [{ employeeId: null }, { employeeId: me.employeeId ?? '-' }] }) },
    select: { id: true, name: true, kind: true, size: true, createdAt: true, employee: { select: { name: true } } },
    orderBy: { createdAt: 'desc' },
  })
  const people = isMgr ? await db.employee.findMany({ where: { status: { not: 'OFFBOARDED' } }, select: { id: true, name: true }, orderBy: { name: 'asc' } }) : []
  return (
    <>
      <div className="head"><h1>Documents</h1></div>
      <div className="grid" style={{ gridTemplateColumns: isMgr ? 'minmax(0,2fr) minmax(0,1fr)' : 'minmax(0,1fr)' }}>
        <div className="card scroll">
          <table className="stack">
            <thead><tr><th>File</th><th>Belongs to</th><th>Type</th><th>Added</th><th></th></tr></thead>
            <tbody>
              {docs.length ? docs.map((d) => (
                <tr key={d.id}>
                  <td data-l="File"><div className="who"><Icon name="doc" /><b>{d.name}</b></div></td>
                  <td data-l="Belongs to">{d.employee?.name ?? 'Company'}</td>
                  <td data-l="Type"><Tag v={d.kind} /></td>
                  <td data-l="Added">{fmtDate(d.createdAt)}</td>
                  <td data-l=""><a className="btn s" href={`/api/documents/${d.id}`}><Icon name="down" size={14} />Download</a></td>
                </tr>
              )) : <tr><td colSpan={5} className="muted">No documents yet.</td></tr>}
            </tbody>
          </table>
        </div>
        {isMgr ? <section className="card"><div className="t"><h2>Upload a document</h2></div><UploadForm people={people} /></section> : null}
      </div>
    </>
  )
}
