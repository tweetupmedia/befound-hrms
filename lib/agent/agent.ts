import 'server-only'
import { ensureRates } from '@/lib/fx'
import Anthropic from '@anthropic-ai/sdk'
import { Prisma } from '@prisma/client'
import { db } from '@/lib/db'
import type { SessionUser } from '@/lib/auth'
import { fmtDate, todayUtc } from '@/lib/dates'
import { label } from '@/lib/format'
import { addUserText, applyDecision, runLoop, toolDefs, type CallModel } from './loop'
import { findTool, toolsFor } from './tools'
import type { ChatItem, ChatView, Pending } from './types'

export const MODEL = process.env.AGENT_MODEL || 'claude-opus-5-5'
type Msg = Anthropic.Beta.Messages.BetaMessageParam

export const agentConfigured = () => Boolean(process.env.ANTHROPIC_API_KEY)

let client: Anthropic | null = null
const anthropic = () => (client ??= new Anthropic())

function system(me: SessionUser): string {
  return `You are the HR director for Befound, working inside Befound HRMS, the company's own HR, payroll and employer-of-record platform. Befound employs people in many countries, as direct employees, through its EOR, or as contractors.

You handle people operations end to end: onboarding new hires, keeping the directory accurate, time off, payroll cycles, documents (offer letters, contracts, policies, letters), offboarding, expenses, app access requests, and answering HR questions. Work like a capable, discreet HR director: look things up before acting, use the tools rather than describing what someone could click, and finish the whole job (for a new hire: the profile, which starts onboarding, and an offer letter or contract draft if asked).

Befound runs HR, finance and IT on one record. Hiring, offboarding, team moves, pay changes, expenses and access requests each start a workflow: automatic steps run by themselves (accounts, laptop reservation, payroll totals), and the sensitive ones wait for a named person (finance approves pay and payments, IT approves sensitive access, HR handles contracts and exit conversations). You can start these and report where they stand, but you never approve workflow steps for anyone: send people to Approvals.

How changes work: every tool that changes data shows the user a confirmation card, and nothing changes until they approve it. So when you have what you need, call the tool directly instead of asking "shall I?" in text. If a required detail is missing (email, start date, last day, who reports to whom), ask for it in one short question rather than guessing. Never invent ids: get them from search_people, list_time_off and the other lookups. If a change is declined, acknowledge it and don't retry unless asked.

Permissions: the tools you have are the ones the user's role allows, and each one checks again. Never reveal pay to anyone who isn't an admin, and don't share one employee's private details (time off, documents, pay) with another employee. If the user asks for something their role can't do, say who can (a manager or an admin).

HR questions: answer from company documents first (list_documents with companyWideOnly, then read_document), and say which document you used. For employment law, notice periods, statutory leave or tax in a specific country, give general guidance, say it varies by country and contract, and recommend checking with local counsel or the EOR partner before acting. Never present it as legal advice.

Style: short, plain sentences. Lead with the answer or the result. Use short lists for several items. Dates like "3 Feb 2027". Don't mention tool names, ids or JSON to the user.

The user is ${me.name} (${label(me.role)}${me.employeeId ? `, employee id ${me.employeeId}` : ', no employee profile'}). Today is ${fmtDate(todayUtc())} (${todayUtc().toISOString().slice(0, 10)}).`
}

function caller(me: SessionUser): CallModel {
  const tools = toolDefs(toolsFor(me.role))
  const sys = system(me)
  return async (messages) => {
    const res = await anthropic().beta.messages.create({
      model: MODEL,
      max_tokens: 16000,
      thinking: { type: 'adaptive' },
      output_config: { effort: 'medium' },
      // On a safety decline, the API retries the same request on a fallback model.
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default',
      cache_control: { type: 'ephemeral' },
      system: sys,
      tools,
      messages,
    })
    return res
  }
}

/* --------------------------------------------------------------- storage */

type Conv = { id: string; title: string; messages: Msg[]; pending: Pending | null; updatedAt: Date }

async function load(id: string, me: SessionUser): Promise<Conv | null> {
  const c = await db.agentConversation.findFirst({ where: { id, userId: me.id } })
  if (!c) return null
  return { id: c.id, title: c.title, messages: c.messages as unknown as Msg[], pending: (c.pending as unknown as Pending) ?? null, updatedAt: c.updatedAt }
}

export class Busy extends Error {}

/**
 * Saves over the version we loaded (and only that), so a double-click or a
 * second tab can't run the same pending change twice.
 */
async function write(c: Conv, messages: Msg[], pending: Pending | null) {
  const now = new Date()
  const r = await db.agentConversation.updateMany({
    where: { id: c.id, updatedAt: c.updatedAt },
    data: {
      updatedAt: now,
      messages: messages as unknown as Prisma.InputJsonValue,
      pending: pending ? (pending as unknown as Prisma.InputJsonValue) : Prisma.DbNull,
    },
  })
  if (!r.count) throw new Busy('This conversation is busy or changed in another tab. Reload to see the latest.')
  Object.assign(c, { updatedAt: now, messages, pending })
}

/* ---------------------------------------------------------------- render */

function view(c: Pick<Conv, 'id' | 'title' | 'messages' | 'pending'>, notice?: string): ChatView {
  const items: ChatItem[] = []
  for (const m of c.messages) {
    if (!m.content) continue
    if (typeof m.content === 'string') { items.push({ kind: m.role === 'user' ? 'user' : 'assistant', text: m.content }); continue }
    for (const b of m.content) {
      if (b.type === 'text' && b.text.trim() && b.text !== '…') items.push({ kind: m.role === 'user' ? 'user' : 'assistant', text: b.text })
      else if (b.type === 'tool_use') {
        const t = findTool(b.name)
        if (t && !t.mutates) items.push({ kind: 'activity', text: t.label })
      } else if (b.type === 'tool_result' && typeof b.content === 'string') {
        try {
          const r = JSON.parse(b.content) as { status?: string; action?: string }
          if (r.action && (r.status === 'done' || r.status === 'declined' || r.status === 'failed')) items.push({ kind: 'action', status: r.status, text: r.action })
        } catch { /* a read result, not shown */ }
      }
    }
  }
  // Collapse repeated activity lines ("Searched the directory" x3).
  const tidy = items.filter((it, i) => !(it.kind === 'activity' && items[i - 1]?.kind === 'activity' && items[i - 1].text === it.text))
  return { id: c.id, title: c.title, items: tidy, pending: c.pending?.calls ?? [], notice }
}

export async function getChat(id: string, me: SessionUser): Promise<ChatView | null> {
  const c = await load(id, me)
  return c ? view(c) : null
}

export async function listChats(me: SessionUser) {
  return db.agentConversation.findMany({ where: { userId: me.id }, select: { id: true, title: true, updatedAt: true, pending: true }, orderBy: { updatedAt: 'desc' }, take: 30 })
}

/** A new message from the person. Any pending changes are treated as declined. */
export async function send(id: string | null, text: string, me: SessionUser): Promise<ChatView> {
  await ensureRates()
  let c = id ? await load(id, me) : null
  if (!c) {
    const row = await db.agentConversation.create({ data: { userId: me.id, title: text.replace(/\s+/g, ' ').slice(0, 70) } })
    c = { id: row.id, title: row.title, messages: [], pending: null, updatedAt: row.updatedAt }
  }
  const tools = toolsFor(me.role)
  const msgs = c.pending
    ? await applyDecision(c.messages, c.pending, new Set(), text, tools, { me })
    : addUserText(c.messages, text)
  return advance(c, msgs, me)
}

/** The person approved or declined the pending changes. */
export async function decide(id: string, approved: string[], me: SessionUser): Promise<ChatView> {
  await ensureRates()
  const c = await load(id, me)
  if (!c) throw new Busy('That conversation no longer exists.')
  if (!c.pending) return view(c)
  const pending = c.pending
  // Claim the conversation before running anything, so a second click finds nothing pending.
  await write(c, c.messages, null)
  const ids = new Set(approved.filter((a) => pending.calls.some((p) => p.id === a)))
  const msgs = await applyDecision(c.messages, pending, ids, null, toolsFor(me.role), { me })
  return advance(c, msgs, me)
}

/**
 * Saves `msgs` first (so the person's message and the results of anything that
 * already ran are kept even if the model call fails), then lets the model carry on.
 */
async function advance(c: Conv, msgs: Msg[], me: SessionUser): Promise<ChatView> {
  await write(c, msgs, null)
  const out = await runLoop([...msgs], toolsFor(me.role), { me }, caller(me))
  await write(c, out.messages, out.pending)
  return view(c, out.notice)
}

export async function deleteChat(id: string, me: SessionUser) {
  await db.agentConversation.deleteMany({ where: { id, userId: me.id } })
}
