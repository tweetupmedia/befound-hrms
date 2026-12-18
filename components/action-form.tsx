'use client'
import { useActionState, useEffect, useRef } from 'react'

type State = { error?: string; ok?: string } | undefined
type Action = (s: State, f: FormData) => Promise<State>

/** A form wired to a server action that shows its error or success message. */
export function ActionForm({ action, children, submit, pendingText, small, inline, resetOnOk = true, className }: {
  action: Action; children?: React.ReactNode; submit: string; pendingText?: string; small?: boolean; inline?: boolean; resetOnOk?: boolean; className?: string
}) {
  const [state, run, pending] = useActionState<State, FormData>(action, undefined)
  const ref = useRef<HTMLFormElement>(null)
  useEffect(() => { if (state?.ok && resetOnOk) ref.current?.reset() }, [state, resetOnOk])
  return (
    <form ref={ref} action={run} className={className ?? (inline ? 'af inl' : 'af')}>
      {children}
      <button className={`btn p${small ? ' s' : ''}`} disabled={pending}>{pending ? (pendingText ?? 'Saving…') : submit}</button>
      {state?.error ? <p className="err" role="alert">{state.error}</p> : null}
      {state?.ok ? <p className="okmsg" role="status">{state.ok}</p> : null}
    </form>
  )
}

/** Approve / decline / done buttons for one workflow step. */
export function StepActions({ action, stepId, mode, status, scheduled }: {
  action: Action; stepId: string; mode: 'AUTO' | 'APPROVAL' | 'TASK'; status: string; scheduled?: boolean
}) {
  const [state, run, pending] = useActionState<State, FormData>(action, undefined)
  const btn = (decision: string, text: string, primary = false) => (
    <button className={`btn s${primary ? ' p' : ''}`} name="decision" value={decision} disabled={pending}>{text}</button>
  )
  return (
    <form action={run} className="stepacts">
      <input type="hidden" name="stepId" value={stepId} />
      {mode === 'APPROVAL' && status === 'WAITING' ? (
        <>
          <input name="comment" placeholder="Comment (optional)" maxLength={300} aria-label="Comment" />
          {btn('approve', 'Approve', true)}{btn('decline', 'Decline')}
        </>
      ) : null}
      {mode === 'TASK' && status === 'WAITING' ? btn('complete', 'Mark done', true) : null}
      {mode === 'AUTO' && status === 'WAITING' ? <>{btn('run', scheduled ? 'Run now' : 'Run again', true)}{scheduled ? null : btn('complete', 'Mark done by hand')}</> : null}
      {status === 'FAILED' ? btn('retry', 'Try again', true) : null}
      {state?.error ? <p className="err" role="alert">{state.error}</p> : null}
      {state?.ok ? <span className="okmsg" role="status">{state.ok}</span> : null}
    </form>
  )
}
