'use client'

import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { Fragment, useEffect, useRef, useState } from 'react'
import { Icon } from '@/components/icon'
import type { ChatItem, ChatView } from '@/lib/agent/types'

type ChatLink = { id: string; title: string; waiting: boolean }

/** Paragraphs, "- " lists and **bold**, rendered as elements (never as HTML). */
function Text({ text }: { text: string }) {
  const inline = (s: string) => s.split(/(\*\*[^*]+\*\*)/g).map((p, i) => (p.startsWith('**') && p.endsWith('**') ? <b key={i}>{p.slice(2, -2)}</b> : <Fragment key={i}>{p}</Fragment>))
  const blocks = text.trim().split(/\n{2,}/)
  return (
    <>
      {blocks.map((b, i) => {
        const lines = b.split('\n')
        if (lines.every((l) => /^\s*([-*•]|\d+\.)\s/.test(l))) {
          const Tag = /^\s*\d+\./.test(lines[0]) ? 'ol' : 'ul'
          return <Tag key={i}>{lines.map((l, j) => <li key={j}>{inline(l.replace(/^\s*([-*•]|\d+\.)\s/, ''))}</li>)}</Tag>
        }
        return <p key={i}>{lines.map((l, j) => <Fragment key={j}>{j ? <br /> : null}{inline(l.replace(/^#+\s/, ''))}</Fragment>)}</p>
      })}
    </>
  )
}

function Item({ it }: { it: ChatItem }) {
  if (it.kind === 'user') return <div className="msg me"><Text text={it.text} /></div>
  if (it.kind === 'assistant') return <div className="msg bot"><Text text={it.text} /></div>
  if (it.kind === 'activity') return <div className="act"><Icon name="search" size={14} />{it.text}</div>
  const tone = it.status === 'done' ? 'ok' : it.status === 'declined' ? '' : 'bad'
  const word = it.status === 'done' ? 'Done' : it.status === 'declined' ? 'Declined' : 'Failed'
  return <div className={`act did ${tone}`}><Icon name={it.status === 'done' ? 'check' : 'x'} size={14} /><span><b>{word}:</b> {it.text}</span></div>
}

export function Chat({ ready, initial, chats, ideas, firstName }: {
  ready: boolean; initial: ChatView | null; chats: ChatLink[]; ideas: string[]; firstName: string
}) {
  const router = useRouter()
  const [chat, setChat] = useState<ChatView | null>(initial)
  const [text, setText] = useState('')
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [picked, setPicked] = useState<Set<string>>(() => new Set(initial?.pending.map((p) => p.id)))
  const end = useRef<HTMLDivElement>(null)

  useEffect(() => { end.current?.scrollIntoView({ block: 'end', behavior: 'smooth' }) }, [chat, busy])

  async function call(body: object, optimistic?: string) {
    setError(null)
    setBusy(optimistic ? 'Thinking' : 'Working on it')
    if (optimistic) setChat((c) => ({ id: c?.id ?? null, title: c?.title ?? optimistic, pending: [], items: [...(c?.items ?? []), { kind: 'user', text: optimistic }] }))
    try {
      const r = await fetch('/api/agent', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
      const d = (await r.json().catch(() => ({}))) as { chat?: ChatView; error?: string }
      if (d.chat) {
        setChat(d.chat)
        setPicked(new Set(d.chat.pending.map((p) => p.id)))
        if (d.chat.id && d.chat.id !== initial?.id) window.history.replaceState(null, '', `/assistant?c=${d.chat.id}`)
      }
      if (!r.ok) setError(d.error ?? 'Something went wrong. Try again.')
    } catch {
      setError('Couldn’t reach the server. Check your connection and try again.')
    } finally {
      setBusy(null)
      router.refresh()
    }
  }

  const submit = (t = text) => {
    const v = t.trim()
    if (!v || busy) return
    setText('')
    void call({ action: 'send', id: chat?.id ?? null, text: v }, v)
  }
  const pending = chat?.pending ?? []

  return (
    <div className="hr">
      <aside className="hr-list card">
        <Link className="btn p" href="/assistant"><Icon name="plus" size={16} />New chat</Link>
        <div className="hr-chats">
          {chats.length ? chats.map((c) => (
            <Link key={c.id} href={`/assistant?c=${c.id}`} className={c.id === chat?.id ? 'on' : undefined}>
              <span>{c.title}</span>{c.waiting ? <i className="tag warn">Needs you</i> : null}
            </Link>
          )) : <p className="muted">Your chats show up here.</p>}
        </div>
      </aside>

      <section className="hr-main card">
        <div className="hr-head">
          <span className="av hr-av">HR</span>
          <div><h2>HR director</h2><small className="muted">Onboarding, directory, time off, payroll, documents and offboarding. Nothing changes until you approve it.</small></div>
          {chat?.id ? (
            <button className="btn s" style={{ marginLeft: 'auto', whiteSpace: 'nowrap' }} disabled={Boolean(busy)} onClick={async () => {
              await call({ action: 'delete', id: chat.id })
              router.push('/assistant')
            }}>Delete chat</button>
          ) : null}
        </div>

        <div className="hr-log" aria-live="polite">
          {!ready ? (
            <div className="err">The HR assistant isn’t switched on yet. An admin needs to add an <b>ANTHROPIC_API_KEY</b> environment variable to the app and redeploy.</div>
          ) : null}
          {!chat?.items.length ? (
            <div className="hr-hello">
              <h1>Hi {firstName}, what can I take care of?</h1>
              <div className="hr-ideas">
                {ideas.map((i) => <button key={i} className="tile" disabled={!ready || Boolean(busy)} onClick={() => submit(i)}>{i}</button>)}
              </div>
            </div>
          ) : chat.items.map((it, i) => <Item key={i} it={it} />)}

          {pending.length && !busy ? (
            <div className="approve">
              <b>Approve {pending.length === 1 ? 'this change' : 'these changes'}?</b>
              {pending.map((p) => (
                <label key={p.id} className="approve-row">
                  {pending.length > 1 ? (
                    <input type="checkbox" checked={picked.has(p.id)} onChange={(e) => setPicked((s) => { const n = new Set(s); if (e.target.checked) n.add(p.id); else n.delete(p.id); return n })} />
                  ) : null}
                  <span><small className="muted">{p.label}</small>{p.summary}</span>
                </label>
              ))}
              <div className="acts">
                <button className="btn s" onClick={() => call({ action: 'decide', id: chat!.id, approved: [] })}>Decline</button>
                <button className="btn s p" disabled={!picked.size} onClick={() => call({ action: 'decide', id: chat!.id, approved: [...picked] })}>
                  {pending.length > 1 && picked.size < pending.length ? `Approve ${picked.size} of ${pending.length}` : 'Approve'}
                </button>
              </div>
              <small className="muted">Or type below to change the plan instead.</small>
            </div>
          ) : null}

          {busy ? <div className="act typing"><i /><i /><i />{busy}…</div> : null}
          {chat?.notice ? <div className="act">{chat.notice}</div> : null}
          {error ? <div className="err">{error}</div> : null}
          <div ref={end} />
        </div>

        <form className="hr-input" onSubmit={(e) => { e.preventDefault(); submit() }}>
          <textarea
            value={text} rows={2} maxLength={8000} disabled={!ready}
            placeholder={pending.length ? 'Or tell me what to change…' : 'Ask an HR question or tell me what to do…'}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); submit() } }}
            aria-label="Message the HR director"
          />
          <button className="btn p" disabled={!ready || !text.trim() || Boolean(busy)}>Send</button>
        </form>
      </section>
    </div>
  )
}
