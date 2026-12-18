import { describe, expect, it, vi } from 'vitest'
import { z } from 'zod'
import { addUserText, applyDecision, runLoop, toolDefs, type CallModel } from '@/lib/agent/loop'
import { ToolError, type AgentTool } from '@/lib/agent/types'

const me = { id: 'u1', name: 'Sam', email: 's@x', role: 'ADMIN' as const, employeeId: null, grants: [], disabled: false }
const ctx = { me }

const read: AgentTool = { name: 'look', label: 'Looked', description: 'read', min: 'EMPLOYEE', input: z.object({ q: z.string() }), run: async ({ q }) => ({ found: q }) }
const write = (run: AgentTool['run'] = async () => ({ ok: true })): AgentTool => ({
  name: 'change', label: 'Change', description: 'write', min: 'MANAGER', mutates: true,
  input: z.object({ n: z.number() }), prepare: ({ n }) => `Set to ${n}`, run,
})
const use = (id: string, name: string, input: unknown) => ({ type: 'tool_use' as const, id, name, input, caller: { type: 'direct' as const } })
const text = (t: string) => ({ type: 'text' as const, text: t, citations: null })

function script(...turns: Awaited<ReturnType<CallModel>>[]) {
  const fn = vi.fn<CallModel>()
  for (const t of turns) fn.mockResolvedValueOnce(t)
  return fn
}

describe('agent loop', () => {
  it('runs reads straight away and returns the answer', async () => {
    const call = script(
      { content: [use('t1', 'look', { q: 'amara' })] as never, stop_reason: 'tool_use' },
      { content: [text('Amara is Head of People.')] as never, stop_reason: 'end_turn' },
    )
    const out = await runLoop([{ role: 'user', content: 'who is amara' }], [read], ctx, call)
    expect(out.pending).toBeNull()
    expect(out.messages).toHaveLength(4)
    expect(out.messages[2]).toEqual({ role: 'user', content: [{ type: 'tool_result', tool_use_id: 't1', content: '{"found":"amara"}' }] })
  })

  it('stops before a change and only runs it once approved', async () => {
    const run = vi.fn(async () => ({ ok: true }))
    const tools = [read, write(run)]
    const call = script({ content: [use('a', 'look', { q: 'x' }), use('b', 'change', { n: 3 })] as never, stop_reason: 'tool_use' })
    const out = await runLoop([{ role: 'user', content: 'do it' }], tools, ctx, call)
    expect(run).not.toHaveBeenCalled()
    expect(out.pending?.calls).toEqual([{ id: 'b', name: 'change', input: { n: 3 }, summary: 'Set to 3', label: 'Change' }])
    expect(out.pending?.results.map((r) => r.tool_use_id)).toEqual(['a'])

    const msgs = await applyDecision(out.messages, out.pending!, new Set(['b']), null, tools, ctx)
    expect(run).toHaveBeenCalledOnce()
    const last = msgs.at(-1)!.content as { tool_use_id: string; content: string }[]
    expect(last.map((r) => r.tool_use_id)).toEqual(['a', 'b'])
    expect(JSON.parse(last[1].content)).toMatchObject({ status: 'done', action: 'Set to 3' })
  })

  it('records a decline without running the change, with the person’s note', async () => {
    const run = vi.fn(async () => ({}))
    const pending = { calls: [{ id: 'b', name: 'change', input: { n: 1 }, summary: 'Set to 1', label: 'Change' }], results: [] }
    const msgs = await applyDecision([{ role: 'assistant', content: [use('b', 'change', { n: 1 })] as never }], pending, new Set(), 'make it 2', [write(run)], ctx)
    expect(run).not.toHaveBeenCalled()
    const c = msgs.at(-1)!.content as { type: string; content?: string; text?: string }[]
    expect(JSON.parse(c[0].content!).status).toBe('declined')
    expect(c[1]).toEqual({ type: 'text', text: 'make it 2' })
  })

  it('refuses tools outside the user’s role and bad input, and lets the model recover', async () => {
    const call = script(
      { content: [use('x', 'payroll_secret', {}), use('y', 'look', { q: 5 })] as never, stop_reason: 'tool_use' },
      { content: [text('Sorry.')] as never, stop_reason: 'end_turn' },
    )
    const out = await runLoop([{ role: 'user', content: 'hi' }], [read], ctx, call)
    const results = out.messages[2].content as { is_error?: boolean; content: string }[]
    expect(results.every((r) => r.is_error)).toBe(true)
    expect(results[0].content).toMatch(/can’t use payroll_secret/)
    expect(results[1].content).toMatch(/Invalid input/)
  })

  it('turns a ToolError from prepare into an error result instead of asking', async () => {
    const bad: AgentTool = { ...write(), prepare: () => { throw new ToolError('Already offboarded.') } }
    const call = script(
      { content: [use('b', 'change', { n: 1 })] as never, stop_reason: 'tool_use' },
      { content: [text('They are already offboarded.')] as never, stop_reason: 'end_turn' },
    )
    const out = await runLoop([{ role: 'user', content: 'x' }], [bad], ctx, call)
    expect(out.pending).toBeNull()
    expect((out.messages[2].content as { content: string }[])[0].content).toBe('Already offboarded.')
  })

  it('handles refusals and caps the number of steps', async () => {
    const refused = await runLoop([{ role: 'user', content: 'x' }], [], ctx, script({ content: [], stop_reason: 'refusal' }))
    expect(refused.notice).toMatch(/can’t help/)
    const forever = vi.fn<CallModel>(async () => ({ content: [use(String(Math.random()), 'look', { q: 'a' })] as never, stop_reason: 'tool_use' }))
    const out = await runLoop([{ role: 'user', content: 'x' }], [read], ctx, forever)
    expect(forever).toHaveBeenCalledTimes(12)
    expect(out.notice).toMatch(/too many steps/)
  })

  it('joins text onto a trailing user turn', () => {
    expect(addUserText([{ role: 'assistant', content: 'hi' }], 'yo').at(-1)).toEqual({ role: 'user', content: 'yo' })
    const joined = addUserText([{ role: 'user', content: [{ type: 'tool_result', tool_use_id: 'a', content: '1' }] }], 'yo')
    expect(joined).toHaveLength(1)
    expect((joined[0].content as unknown[]).at(-1)).toEqual({ type: 'text', text: 'yo' })
  })

  it('builds JSON schemas without the $schema key', () => {
    const [d] = toolDefs([write()])
    expect(d.input_schema).toMatchObject({ type: 'object', properties: { n: { type: 'number' } }, required: ['n'] })
    expect(d.input_schema).not.toHaveProperty('$schema')
  })
})
