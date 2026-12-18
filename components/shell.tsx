'use client'

import Link from 'next/link'
import { usePathname, useRouter } from 'next/navigation'
import { useEffect, useRef, useState } from 'react'
import { Icon } from './icon'
import type { NavGroup } from './nav'

type Hit = { label: string; sub: string; href: string; kind: 'person' | 'page' }
type Note = { text: string; when: string; href: string }

export function Shell({
  nav, user, notes, logout, children,
}: {
  nav: NavGroup[]
  user: { name: string; role: string }
  notes: Note[]
  logout: () => Promise<void>
  children: React.ReactNode
}) {
  const path = usePathname()
  const router = useRouter()
  const [drawer, setDrawer] = useState(false)
  // Groups start folded so the sidebar stays calm; the one holding the current page is open.
  const [opened, setOpened] = useState<Record<string, boolean>>({})
  const [pop, setPop] = useState<'notes' | 'me' | null>(null)
  const [q, setQ] = useState('')
  const [hits, setHits] = useState<Hit[]>([])
  const [sel, setSel] = useState(0)
  const input = useRef<HTMLInputElement>(null)

  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); input.current?.focus() }
      if (e.key === 'Escape') { setPop(null); setDrawer(false); setQ('') }
    }
    window.addEventListener('keydown', k)
    return () => window.removeEventListener('keydown', k)
  }, [])
  useEffect(() => {
    const v = q.trim()
    if (!v) return
    const ctl = new AbortController()
    const t = setTimeout(() => {
      fetch(`/api/search?q=${encodeURIComponent(v)}`, { signal: ctl.signal })
        .then((r) => (r.ok ? r.json() : { hits: [] }))
        .then((d: { hits: Hit[] }) => { setHits(d.hits); setSel(0) })
        .catch(() => {})
    }, 150)
    return () => { clearTimeout(t); ctl.abort() }
  }, [q])

  const toggle = (g: string) => setOpened((c) => ({ ...c, [g]: !c[g] }))
  const shown = q.trim() ? hits : []
  const closeOnLink = (e: React.MouseEvent) => { if ((e.target as HTMLElement).closest('a')) { setDrawer(false); setPop(null) } }
  const go = (h?: Hit) => { if (!h) return; setQ(''); input.current?.blur(); router.push(h.href) }
  const isOn = (href: string) => (href === '/' ? path === '/' : path === href || path.startsWith(href + '/'))
  const initials = user.name.split(' ').map((w) => w[0]).slice(0, 2).join('')

  return (
    <div className={drawer ? 'nav' : undefined} style={{ height: '100%' }}>
      <header className="top">
        <button className="menu-btn" aria-label="Open menu" onClick={() => setDrawer((d) => !d)}><Icon name="menu" /></button>
        <Link className="logo" href="/" aria-label="Befound home">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/logo-black.png" alt="befound" />
        </Link>
        <div className="search">
          <Icon name="search" />
          <input
            ref={input} type="search" placeholder="Search for people or pages" autoComplete="off" aria-label="Search"
            value={q} onChange={(e) => setQ(e.target.value)}
            onKeyDown={(e) => {
              if (!shown.length) return
              if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
                e.preventDefault()
                setSel((s) => (s + (e.key === 'ArrowDown' ? 1 : -1) + shown.length) % shown.length)
              }
              if (e.key === 'Enter') { e.preventDefault(); go(shown[sel]) }
            }}
          />
          <kbd>⌘K</kbd>
          <div className={`results ${q.trim() ? 'open' : ''}`} role="listbox">
            {shown.length ? shown.map((h, i) => (
              <button key={h.href + i} className={i === sel ? 'sel' : ''} onMouseDown={(e) => { e.preventDefault(); go(h) }}>
                <Icon name={h.kind === 'person' ? 'user' : 'right'} size={16} />{h.label}<small>{h.sub}</small>
              </button>
            )) : <p className="muted" style={{ margin: '8px 10px' }}>No matches</p>}
          </div>
        </div>
        <div className="tools">
          <button className="ib" aria-label="Notifications" onClick={() => setPop(pop === 'notes' ? null : 'notes')}>
            <Icon name="bell" />{notes.length ? <span className="dot">{notes.length}</span> : null}
          </button>
          <button className="me" onClick={() => setPop(pop === 'me' ? null : 'me')} aria-haspopup="true">
            <span className="av">{initials}</span>
            <div><b>{user.name}</b><span>Befound · {user.role}</span></div>
          </button>
        </div>
        <div className={`pop ${pop === 'notes' ? 'open' : ''}`} onClick={closeOnLink}>
          <h4>Notifications</h4>
          {notes.length ? notes.map((n, i) => (
            <Link key={i} className="note" href={n.href} style={{ color: 'inherit', textDecoration: 'none' }}>
              <Icon name="bell" size={16} /><div><p>{n.text}</p><small>{n.when}</small></div>
            </Link>
          )) : <p className="muted" style={{ margin: '0 8px 8px' }}>You’re all caught up.</p>}
        </div>
        <div className={`pop ${pop === 'me' ? 'open' : ''}`} style={{ width: 240 }}>
          <h4>{user.name}</h4>
          <form action={logout}><button className="btn"><Icon name="logout" />Sign out</button></form>
        </div>
      </header>

      <div className="shell">
        <aside className="side" onClick={closeOnLink}>
          <nav>
            {nav.map((g) => g.href ? (
              <Link key={g.label} href={g.href} className={isOn(g.href) ? 'on' : ''}><Icon name={g.icon} />{g.label}</Link>
            ) : (
              <div key={g.label}>
                {(() => {
                  const has = g.kids!.some((k) => isOn(k.href))
                  const c = !opened[g.label] && !has
                  return (
                    <>
                      <button className={`grp ${c ? 'closed' : ''}`} aria-expanded={!c} onClick={() => toggle(g.label)}>
                        <Icon name={g.icon} />{g.label}<span className="chev"><Icon name="chev" size={16} /></span>
                      </button>
                      <div className="sub">
                        {g.kids!.map((k) => <Link key={k.href} href={k.href} className={isOn(k.href) ? 'on' : ''}>{k.label}</Link>)}
                      </div>
                    </>
                  )
                })()}
              </div>
            ))}
          </nav>
        </aside>
        <div className="scrim" onClick={() => setDrawer(false)} />
        <main onClick={() => pop && setPop(null)}>{children}</main>
      </div>
    </div>
  )
}
