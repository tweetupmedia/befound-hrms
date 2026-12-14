import { label, tone } from '@/lib/format'
export function Tag({ v }: { v: string }) {
  return <span className={`tag ${tone(v)}`}>{label(v)}</span>
}
