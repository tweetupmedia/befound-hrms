import type { z } from 'zod'
import type { Role } from '@prisma/client'
import type { SessionUser } from '@/lib/auth'

export type ToolCtx = { me: SessionUser }

 
export type AgentTool<S extends z.ZodObject<any> = z.ZodObject<any>> = {
  name: string
  /** Short past-tense line shown in the chat for reads, or a heading for approval cards. */
  label: string
  description: string
  /** Lowest role that may use the tool. */
  min: Role
  /** Changes data: needs the person's approval before `run`. */
  mutates?: boolean
  input: S
  /** For changes: checks the request and returns the sentence the person approves. Throw ToolError to refuse. */
  prepare?: (input: z.infer<S>, ctx: ToolCtx) => string | Promise<string>
  run: (input: z.infer<S>, ctx: ToolCtx) => Promise<unknown>
}

/** An error the model should see and recover from (bad id, not allowed, overlap...). */
export class ToolError extends Error {}

/** A change waiting for the person's approval. */
export type PendingCall = { id: string; name: string; input: unknown; summary: string; label: string }
export type Pending = { calls: PendingCall[]; results: { tool_use_id: string; content: string; is_error?: boolean }[] }

/** What the chat UI renders. */
export type ChatItem =
  | { kind: 'user'; text: string }
  | { kind: 'assistant'; text: string }
  | { kind: 'activity'; text: string }
  | { kind: 'action'; status: 'done' | 'declined' | 'failed'; text: string }

export type ChatView = {
  id: string | null
  title: string
  items: ChatItem[]
  pending: PendingCall[]
  notice?: string
}
