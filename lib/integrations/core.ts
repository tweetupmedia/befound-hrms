/**
 * Shared plumbing for outside systems. Every integration reads its keys from
 * environment variables only. With keys missing it does nothing outside
 * Befound and says what to set up instead, so workflows never pretend.
 */
import { createHash } from 'node:crypto'
import { db } from '@/lib/db'

export type EnvVar = { name: string; required: boolean; help: string; secret?: boolean }
export type IntegrationInfo = { key: string; name: string; does: string; env: EnvVar[]; docs: string; mode?: () => string }

export const env = (n: string) => process.env[n]?.trim() || undefined
export const missing = (i: IntegrationInfo) => i.env.filter((e) => e.required && !env(e.name)).map((e) => e.name)
export const configured = (i: IntegrationInfo) => missing(i).length === 0

/** What to tell people when an integration isn't set up. */
export const notConnected = (i: IntegrationInfo, what: string) =>
  `${i.name} isn’t connected, so ${what}. Set ${missing(i).join(', ')} (Admin › Integrations).`

export class IntegrationError extends Error {}

/** fetch with a timeout and an error that names the service and status, never the credentials. */
export async function call<T = unknown>(service: string, url: string, init: RequestInit & { raw?: boolean } = {}): Promise<T> {
  const res = await fetch(url, { ...init, signal: AbortSignal.timeout(20_000) })
  if (!res.ok) {
    let detail = ''
    try { detail = (await res.text()).slice(0, 300) } catch {}
    throw new IntegrationError(`${service} answered ${res.status}${detail ? `: ${detail}` : ''}`)
  }
  if (init.raw) return res as unknown as T
  if (res.status === 204) return undefined as T
  const text = await res.text()
  return (text ? JSON.parse(text) : undefined) as T
}

/* ------------------------------------------------------- external links */

type Key = { system: string; entityType: string; entityId: string; purpose: string }
const where = (k: Key) => ({ system_entityType_entityId_purpose: k })

export const findLink = (k: Key) => db.externalLink.findUnique({ where: where(k) })
export async function saveLink(k: Key, externalId: string, status?: string, data?: object) {
  return db.externalLink.upsert({
    where: where(k),
    create: { ...k, externalId, status: status ?? null, data: data ?? undefined },
    update: { externalId, status: status ?? null, ...(data ? { data } : {}) },
  })
}

/** A stable UUID for an operation, so a retried payment is recognised as the same one. */
export function stableUuid(seed: string): string {
  const h = createHash('sha256').update(seed).digest('hex')
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-a${h.slice(17, 20)}-${h.slice(20, 32)}`
}
