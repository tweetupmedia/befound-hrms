'use client'
import { useActionState, useRef } from 'react'
import { uploadDocument, type FormState } from '../actions'

export function UploadForm({ people }: { people: { id: string; name: string }[] }) {
  const ref = useRef<HTMLFormElement>(null)
  const [state, action, pending] = useActionState<FormState, FormData>(async (s, f) => {
    const r = await uploadDocument(s, f)
    if (r?.ok) ref.current?.reset()
    return r
  }, undefined)
  return (
    <form ref={ref} action={action} style={{ display: 'grid', gap: 14 }}>
      {state?.error ? <p className="err" role="alert">{state.error}</p> : null}
      {state?.ok ? <p className="tag ok" role="status" style={{ height: 'auto', padding: '8px 12px', borderRadius: 10 }}>{state.ok}</p> : null}
      <div className="f"><label htmlFor="file">File (up to 5 MB)</label><input id="file" name="file" type="file" required style={{ paddingTop: 8 }} /></div>
      <div className="two">
        <div className="f"><label htmlFor="kind">Type</label>
          <select id="kind" name="kind" defaultValue="OTHER"><option value="CONTRACT">Contract</option><option value="POLICY">Policy</option><option value="PAYSLIP">Payslip</option><option value="TAX">Tax</option><option value="OTHER">Other</option></select></div>
        <div className="f"><label htmlFor="employeeId">Belongs to</label>
          <select id="employeeId" name="employeeId" defaultValue=""><option value="">Whole company</option>{people.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></div>
      </div>
      <div className="acts"><button className="btn p" disabled={pending}>{pending ? 'Uploading…' : 'Upload'}</button></div>
    </form>
  )
}
