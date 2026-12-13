'use client'
import { useActionState } from 'react'
import { login } from './actions'

export function LoginForm() {
  const [state, action, pending] = useActionState(login, undefined)
  return (
    <form action={action}>
      {state?.error ? <p className="err" role="alert">{state.error}</p> : null}
      <div className="f"><label htmlFor="email">Work email</label><input id="email" name="email" type="email" autoComplete="username" required /></div>
      <div className="f"><label htmlFor="password">Password</label><input id="password" name="password" type="password" autoComplete="current-password" required /></div>
      <button className="btn p" disabled={pending} style={{ justifyContent: 'center' }}>{pending ? 'Signing in…' : 'Sign in'}</button>
    </form>
  )
}
