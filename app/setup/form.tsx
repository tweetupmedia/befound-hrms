'use client'
import { useActionState } from 'react'
import { setupAdmin } from './actions'

export function SetupForm() {
  const [state, action, pending] = useActionState(setupAdmin, undefined)
  return (
    <form action={action}>
      {state?.error ? <p className="err" role="alert">{state.error}</p> : null}
      <div className="f"><label htmlFor="name">Your name</label><input id="name" name="name" required autoComplete="name" /></div>
      <div className="f"><label htmlFor="email">Work email</label><input id="email" name="email" type="email" required autoComplete="username" /></div>
      <div className="f"><label htmlFor="password">Password (12+ characters)</label><input id="password" name="password" type="password" minLength={12} required autoComplete="new-password" /></div>
      <button className="btn p" disabled={pending} style={{ justifyContent: 'center' }}>{pending ? 'Creating…' : 'Create admin account'}</button>
    </form>
  )
}
