import { initials } from '@/lib/format'
export function Who({ name, sub, href }: { name: string; sub?: string; href?: string }) {
  const body = (<div><b>{name}</b>{sub ? <small>{sub}</small> : null}</div>)
  return (
    <div className="who">
      <span className="av">{initials(name)}</span>
      {href ? <a href={href}>{body}</a> : body}
    </div>
  )
}
