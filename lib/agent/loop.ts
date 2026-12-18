import { z } from 'zod'
import type Anthropic from '@anthropic-ai/sdk'
import { ToolError, type AgentTool, type Pending, type ToolCtx } from './types'

type Msg = Anthropic.Beta.Messages.BetaMessageParam
type Block = Anthropic.Beta.Messages.BetaContentBlock
type Result = Pending['results'][number]

export type CallModel = (messages: Msg[]) => Promise<{ content: Block[]; stop_reason: string | null }>

/** Upper bound on model calls for one message from the person. */
export const MAX_STEPS = 12

export type Outcome = { messages: Msg[]; pending: Pending | null; notice?: string }

const json = (v: unknown) => JSON.stringify(v ?? null)

/** Tool definitions for the API, generated from each tool's Zod schema. */
export function toolDefs(tools: AgentTool[]): Anthropic.Beta.Messages.BetaTool[] {
  return tools.map((t) => {
     
    const { $schema, ...schema } = z.toJSONSchema(t.input) as Record<string, unknown>
    return { name: t.name, description: t.description, input_schema: schema as Anthropic.Beta.Messages.BetaTool.InputSchema }
  })
}

function parse(tool: AgentTool, input: unknown) {
  const p = tool.input.safeParse(input)
  if (!p.success) throw new ToolError(`Invalid input: ${p.error.issues.map((i) => `${i.path.join('.') || 'input'} ${i.message}`).join('; ')}`)
  return p.data
}

const errText = (e: unknown) => (e instanceof ToolError ? e.message : 'Something went wrong running that. Tell the user it failed and suggest trying again or doing it from the page.')

/**
 * Runs the model until it answers, or until it wants to change something.
 * Reads run straight away. Changes stop the loop and come back as `pending`
 * so a person can approve them; `applyDecision` then records what they chose.
 */
export async function runLoop(messages: Msg[], tools: AgentTool[], ctx: ToolCtx, callModel: CallModel): Promise<Outcome> {
  for (let step = 0; step < MAX_STEPS; step++) {
    const res = await callModel(messages)
    // Keep every block exactly as returned (thinking included) so the history replays unchanged.
    messages.push({ role: 'assistant', content: res.content.length ? res.content : [{ type: 'text', text: '…' }] })

    if (res.stop_reason === 'refusal') return { messages, pending: null, notice: 'The assistant can’t help with that request. Try rephrasing it, or do it from the page.' }
    if (res.stop_reason === 'pause_turn') continue

    const uses = res.content.filter((b): b is Anthropic.Beta.Messages.BetaToolUseBlock => b.type === 'tool_use')
    if (!uses.length) {
      return { messages, pending: null, notice: res.stop_reason === 'max_tokens' ? 'That answer was cut off. Ask the assistant to continue.' : undefined }
    }

    const results: Result[] = []
    const calls: Pending['calls'] = []
    for (const u of uses) {
      const tool = tools.find((t) => t.name === u.name)
      try {
        if (res.stop_reason !== 'tool_use') throw new ToolError('Your output was cut off before this call was complete. Try again with a shorter input.')
        if (!tool) throw new ToolError(`The user’s role can’t use ${u.name}.`)
        const input = parse(tool, u.input)
        if (tool.mutates) {
          const summary = tool.prepare ? await tool.prepare(input, ctx) : tool.label
          calls.push({ id: u.id, name: tool.name, input, summary, label: tool.label })
        } else {
          results.push({ tool_use_id: u.id, content: json(await tool.run(input, ctx)) })
        }
      } catch (e) {
        if (!(e instanceof ToolError)) console.error(`[agent] ${u.name} failed`, e)
        results.push({ tool_use_id: u.id, content: errText(e), is_error: true })
      }
    }

    if (calls.length) return { messages, pending: { calls, results } }
    messages.push({ role: 'user', content: results.map((r) => ({ type: 'tool_result', ...r })) })
  }
  return { messages, pending: null, notice: 'The assistant took too many steps on that. Ask it to carry on, or narrow the request.' }
}

/**
 * Applies the person's decision on pending changes: runs the approved ones and
 * appends every tool result in one user message. `approved` holds the ids they
 * approved; the rest are declined. `note` is an optional message sent alongside.
 * Call `runLoop` afterwards to let the model carry on.
 */
export async function applyDecision(
  messages: Msg[], pending: Pending, approved: Set<string>, note: string | null, tools: AgentTool[], ctx: ToolCtx,
): Promise<Msg[]> {
  const results: Result[] = [...pending.results]
  for (const c of pending.calls) {
    const tool = tools.find((t) => t.name === c.name)
    if (!approved.has(c.id)) {
      results.push({ tool_use_id: c.id, content: json({ status: 'declined', action: c.summary, note: 'The user declined this change. Don’t retry it unless they ask.' }) })
      continue
    }
    try {
      if (!tool) throw new ToolError('Not allowed.')
      const out = await tool.run(parse(tool, c.input), ctx)
      results.push({ tool_use_id: c.id, content: json({ status: 'done', action: c.summary, result: out }) })
    } catch (e) {
      if (!(e instanceof ToolError)) console.error(`[agent] ${c.name} failed`, e)
      results.push({ tool_use_id: c.id, content: json({ status: 'failed', action: c.summary, error: errText(e) }), is_error: true })
    }
  }
  // Keep results in the order the model asked for them, all in one message.
  const last = messages.at(-1)
  const order = new Map<string, number>()
  if (last && Array.isArray(last.content)) last.content.forEach((b, i) => { if (b.type === 'tool_use') order.set(b.id, i) })
  results.sort((a, b) => (order.get(a.tool_use_id) ?? 0) - (order.get(b.tool_use_id) ?? 0))
  return [...messages, {
    role: 'user',
    content: [
      ...results.map((r) => ({ type: 'tool_result' as const, ...r })),
      ...(note ? [{ type: 'text' as const, text: note }] : []),
    ],
  }]
}

/** Adds the person's message, joining it onto a trailing user turn if there is one. */
export function addUserText(messages: Msg[], text: string): Msg[] {
  const last = messages.at(-1)
  if (last?.role !== 'user') return [...messages, { role: 'user', content: text }]
  const blocks = typeof last.content === 'string' ? [{ type: 'text' as const, text: last.content }] : last.content
  return [...messages.slice(0, -1), { role: 'user', content: [...blocks, { type: 'text', text }] }]
}
