import type { Area, Prisma } from '@prisma/client'
import { db } from './db'

/** Who did something. Automatic workflow steps act as "Befound" on behalf of the person who triggered them. */
export type Actor = { id: string | null; name: string }
export const SYSTEM: Actor = { id: null, name: 'Befound (automatic)' }
export const actorOf = (u: { id: string; name: string }): Actor => ({ id: u.id, name: u.name })

export async function audit(a: {
  actor: Actor
  action: string
  area?: Area
  entityType: string
  entityId: string
  summary: string
  data?: Prisma.InputJsonValue
}) {
  await db.auditEvent.create({
    data: {
      actorId: a.actor.id, actorName: a.actor.name, action: a.action, area: a.area ?? null,
      entityType: a.entityType, entityId: a.entityId, summary: a.summary.slice(0, 500), data: a.data,
    },
  })
}
