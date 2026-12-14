'use client'
import { useActionState } from 'react'
import { requestLeave, type FormState } from '../actions'

export function RequestForm({ people, defaultId }: { people: { id: string; name: string }[] | null; defaultId: string | null }) {
  const [state, action, pending] = useActionState<FormState, FormData>(requestLeave, undefined)
  return (
    <form action={action} id="request" style={{ display: 'grid', gap: 14 }}>
      {state?.error ? <p className="err" role="alert">{state.error}</p> : null}
      {state?.ok ? <p className="tag ok" role="status" style={{ height: 'auto', padding: '8px 12px', borderRadius: 10 }}>{state.ok}</p> : null}
      {people ? (
        <div className="f"><label htmlFor="employeeId">Person</label>
          <select id="employeeId" name="employeeId" defaultValue={defaultId ?? ''} required>
            <option value="" disabled>Choose someone</option>
            {people.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select></div>
      ) : null}
      <div className="f"><label htmlFor="kind">Type</label>
        <select id="kind" name="kind"><option value="VACATION">Vacation</option><option value="SICK">Sick leave</option><option value="PERSONAL">Personal day</option><option value="PARENTAL">Parental leave</option></select></div>
      <div className="two">
        <div className="f"><label htmlFor="startDate">From</label><input id="startDate" name="startDate" type="date" required /></div>
        <div className="f"><label htmlFor="endDate">To</label><input id="endDate" name="endDate" type="date" required /></div>
      </div>
      <div className="f"><label htmlFor="note">Note (optional)</label><input id="note" name="note" maxLength={500} /></div>
      <div className="acts"><button className="btn p" disabled={pending}>{pending ? 'Sending…' : 'Send request'}</button></div>
    </form>
  )
}
