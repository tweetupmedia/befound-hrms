'use client'
import { useActionState } from 'react'
import { savePerson, type FormState } from '../actions'

type Person = {
  id: string; name: string; email: string; title: string; department: string; country: string
  hireType: string; status: string; startDate: string; managerId: string | null
  salaryAmount: string | null; salaryCurrency: string | null; payoutRecipientId?: string | null
}

export function PersonForm({ person, managers, showPay }: { person?: Person; managers: { id: string; name: string }[]; showPay: boolean }) {
  const [state, action, pending] = useActionState<FormState, FormData>(savePerson.bind(null, person?.id ?? null), undefined)
  const v = person
  return (
    <form action={action}>
      {state?.error ? <p className="err" role="alert">{state.error}</p> : null}
      <div className="two">
        <div className="f"><label htmlFor="name">Full name</label><input id="name" name="name" required defaultValue={v?.name} /></div>
        <div className="f"><label htmlFor="email">Work email</label><input id="email" name="email" type="email" required defaultValue={v?.email} /></div>
      </div>
      <div className="two">
        <div className="f"><label htmlFor="title">Job title</label><input id="title" name="title" required defaultValue={v?.title} /></div>
        <div className="f"><label htmlFor="department">Department</label>
          <select id="department" name="department" defaultValue={v?.department ?? 'Engineering'}>
            {['Engineering', 'People', 'Finance', 'Sales', 'Operations', 'Marketing'].map((d) => <option key={d}>{d}</option>)}
          </select></div>
      </div>
      <div className="two">
        <div className="f"><label htmlFor="country">Country of work</label><input id="country" name="country" required defaultValue={v?.country} /></div>
        <div className="f"><label htmlFor="hireType">Hire type</label>
          <select id="hireType" name="hireType" defaultValue={v?.hireType ?? 'EOR'}>
            <option value="EOR">EOR</option><option value="EMPLOYEE">Employee</option><option value="CONTRACTOR">Contractor</option>
          </select></div>
      </div>
      <div className="two">
        <div className="f"><label htmlFor="startDate">Start date</label><input id="startDate" name="startDate" type="date" required defaultValue={v?.startDate} /></div>
        <div className="f"><label htmlFor="status">Status</label>
          <select id="status" name="status" defaultValue={v?.status ?? 'INVITED'}>
            <option value="INVITED">Invited</option><option value="ONBOARDING">Onboarding</option><option value="ACTIVE">Active</option>{v?.status === 'OFFBOARDED' ? <option value="OFFBOARDED">Offboarded</option> : null}
          </select></div>
      </div>
      <div className="f"><label htmlFor="managerId">Manager</label>
        <select id="managerId" name="managerId" defaultValue={v?.managerId ?? ''}>
          <option value="">No manager</option>
          {managers.filter((m) => m.id !== v?.id).map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
        </select></div>
      {showPay ? (
        <div className="two">
          <div className="f"><label htmlFor="salaryAmount">Monthly salary{v ? ' (changes go to finance for approval)' : ''}</label><input id="salaryAmount" name="salaryAmount" inputMode="decimal" defaultValue={v?.salaryAmount ?? ''} /></div>
          <div className="f"><label htmlFor="salaryCurrency">Currency</label><input id="salaryCurrency" name="salaryCurrency" maxLength={3} placeholder="EUR" defaultValue={v?.salaryCurrency ?? ''} /></div>
        </div>
      ) : null}
      {showPay ? (
        <div className="f"><label htmlFor="payoutRecipientId">Wise recipient id (contractor pay and reimbursements{v ? '; changes go to finance for approval' : ''})</label>
          <input id="payoutRecipientId" name="payoutRecipientId" maxLength={40} defaultValue={v?.payoutRecipientId ?? ''} /></div>
      ) : null}
      {showPay && !v ? (
        <div className="two">
          <div className="f"><label htmlFor="createLogin"><input id="createLogin" name="createLogin" type="checkbox" style={{ width: 'auto', height: 'auto', marginRight: 8 }} />Create a login for them</label></div>
          <div className="f"><label htmlFor="password">Temporary password</label><input id="password" name="password" type="password" minLength={10} autoComplete="new-password" /></div>
        </div>
      ) : null}
      <div className="acts"><button className="btn p" disabled={pending}>{pending ? 'Saving…' : v ? 'Save changes' : 'Add person'}</button></div>
    </form>
  )
}
