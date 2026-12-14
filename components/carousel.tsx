'use client'
import { useRef, useState } from 'react'
import { Icon } from './icon'

const SLIDES = [
  { t: 'Contracts drafted from a job description', d: 'Product update', bg: '#153b35' },
  { t: 'Payroll in 40 more countries', d: 'Product update', bg: '#e8512f' },
  { t: 'Time-off balances in the mobile app', d: 'Product update', bg: '#176c58' },
]

export function NewsCarousel() {
  const ref = useRef<HTMLDivElement>(null)
  const [i, setI] = useState(0)
  const go = (n: number) => {
    const el = ref.current
    if (!el) return
    const k = (n + SLIDES.length) % SLIDES.length
    el.scrollTo({ left: k * el.clientWidth, behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' })
  }
  return (
    <>
      <div
        className="car" ref={ref} tabIndex={0} aria-label="Product news"
        onScroll={(e) => setI(Math.round(e.currentTarget.scrollLeft / e.currentTarget.clientWidth))}
        onKeyDown={(e) => { if (e.key === 'ArrowRight') go(i + 1); if (e.key === 'ArrowLeft') go(i - 1) }}
      >
        {SLIDES.map((s) => (
          <div key={s.t} className="slide" style={{ background: s.bg }}>
            <svg viewBox="0 0 220 170" preserveAspectRatio="xMaxYMid meet" aria-hidden="true">
              <circle cx="150" cy="85" r="60" fill="#fff" opacity=".14" />
              <rect x="105" y="35" width="90" height="100" rx="10" fill="#fff" opacity=".92" />
              <rect x="117" y="52" width="50" height="7" rx="3" fill={s.bg} />
              <rect x="117" y="70" width="64" height="5" rx="2" fill="#c9e6d8" />
              <rect x="117" y="82" width="56" height="5" rx="2" fill="#c9e6d8" />
              <rect x="117" y="106" width="36" height="16" rx="8" fill="#e8512f" />
            </svg>
            <b>{s.t}</b><span>{s.d}</span>
          </div>
        ))}
      </div>
      <div className="cnav">
        <button className="ar" aria-label="Previous" onClick={() => go(i - 1)}><Icon name="left" size={16} /></button>
        {SLIDES.map((s, k) => <button key={s.t} className={`d ${k === i ? 'on' : ''}`} aria-label={`Slide ${k + 1}`} onClick={() => go(k)} />)}
        <button className="ar" aria-label="Next" onClick={() => go(i + 1)}><Icon name="right" size={16} /></button>
      </div>
    </>
  )
}
