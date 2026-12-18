import Link from 'next/link'
import { ActionForm } from '@/components/action-form'
import { requirePermission } from '@/lib/auth'
import { db } from '@/lib/db'
import { label } from '@/lib/format'
import { ALL_PERMISSIONS, PERMISSIONS, roleHas } from '@/lib/permissions'
import { updateUserAccess } from '../../ops-actions'

export const metadata = { title: 'Access and permissions' }
export const dynamic = 'force-dynamic'

export default async function Access() {
  await requirePermission('access.manage')
  const users = await db.user.findMany({ include: { employee: { select: { id: true, title: true } } }, orderBy: [{ disabled: 'asc' }, { name: 'asc' }] })
  return (
    <>
      <div className="head"><h1>Access and permissions</h1></div>
      <p className="muted" style={{ marginTop: -10 }}>
        One login for HR, finance and IT. The role sets the basics (admins can do everything, managers run their teams, employees use self-service).
        Tick extra permissions to make someone, say, the finance approver or the IT owner without making them an admin. Every change is in the audit log.
      </p>
      <div className="card scroll">
        <table className="stack">
          <thead><tr><th>Person</th><th>Role and extra permissions</th></tr></thead>
          <tbody>
            {users.map((u) => (
              <tr key={u.id}>
                <td data-l="Person" style={{ verticalAlign: 'top', minWidth: 200 }}>
                  <b>{u.employee ? <Link href={`/people/${u.employee.id}`}>{u.name}</Link> : u.name}</b>
                  <small className="muted" style={{ display: 'block' }}>{u.email}</small>
                  <small className="muted" style={{ display: 'block' }}>{u.employee?.title ?? 'No employee profile'}{u.disabled ? ' · login off' : ''}</small>
                </td>
                <td data-l="Access">
                  <ActionForm action={updateUserAccess} submit="Save" small resetOnOk={false} className="af perms">
                    <input type="hidden" name="userId" value={u.id} />
                    <div className="permrow">
                      <select name="role" defaultValue={u.role} aria-label={`Role for ${u.name}`}>
                        {(['EMPLOYEE', 'MANAGER', 'ADMIN'] as const).map((r) => <option key={r} value={r}>{label(r)}</option>)}
                      </select>
                      <label className="chk"><input type="checkbox" name="disabled" defaultChecked={u.disabled} /> Login off</label>
                    </div>
                    <div className="permgrid">
                      {ALL_PERMISSIONS.map((p) => (
                        <label key={p} className="chk" title={PERMISSIONS[p]}>
                          <input type="checkbox" name="grants" value={p} defaultChecked={u.grants.includes(p)} disabled={roleHas(u.role, p)} />
                          <span>{PERMISSIONS[p]}{roleHas(u.role, p) ? <small className="muted"> (from role)</small> : null}</span>
                        </label>
                      ))}
                    </div>
                  </ActionForm>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  )
}
