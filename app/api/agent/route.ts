import { NextResponse } from 'next/server'
import Anthropic from '@anthropic-ai/sdk'
import { z } from 'zod'
import { getUser } from '@/lib/auth'
import { agentConfigured, Busy, decide, deleteChat, getChat, listChats, send } from '@/lib/agent/agent'

export const runtime = 'nodejs'
// A turn can include several model calls and lookups.
export const maxDuration = 300

const Body = z.discriminatedUnion('action', [
  z.object({ action: z.literal('send'), id: z.string().nullable(), text: z.string().trim().min(1).max(8000) }),
  z.object({ action: z.literal('decide'), id: z.string(), approved: z.array(z.string()).max(50) }),
  z.object({ action: z.literal('delete'), id: z.string() }),
])

const fail = (error: string, status: number) => NextResponse.json({ error }, { status })

export async function GET(req: Request) {
  const me = await getUser()
  if (!me) return fail('Sign in first.', 401)
  const id = new URL(req.url).searchParams.get('id')
  if (!id) return NextResponse.json({ chats: await listChats(me) })
  const chat = await getChat(id, me)
  return chat ? NextResponse.json({ chat }) : fail('Not found.', 404)
}

export async function POST(req: Request) {
  const me = await getUser()
  if (!me) return fail('Sign in first.', 401)
  if (!agentConfigured()) return fail('The HR assistant isn’t set up yet. An admin needs to add ANTHROPIC_API_KEY to the app’s environment.', 503)
  const p = Body.safeParse(await req.json().catch(() => null))
  if (!p.success) return fail('Bad request.', 400)
  try {
    const b = p.data
    if (b.action === 'delete') { await deleteChat(b.id, me); return NextResponse.json({ ok: true }) }
    const chat = b.action === 'send' ? await send(b.id, b.text, me) : await decide(b.id, b.approved, me)
    return NextResponse.json({ chat })
  } catch (e) {
    if (e instanceof Busy) return fail(e.message, 409)
    if (e instanceof Anthropic.RateLimitError) return fail('The assistant is getting a lot of requests. Try again in a minute.', 429)
    if (e instanceof Anthropic.AuthenticationError || e instanceof Anthropic.PermissionDeniedError) {
      console.error('[agent] Anthropic credentials rejected', e.message)
      return fail('The assistant’s API key was rejected. An admin needs to check ANTHROPIC_API_KEY.', 503)
    }
    if (e instanceof Anthropic.APIError) {
      console.error('[agent] Anthropic API error', e.status, e.message)
      return fail('The assistant couldn’t answer just now. Your message is saved; try sending again.', 502)
    }
    console.error('[agent] failed', e)
    return fail('Something went wrong. Your message is saved; try again.', 500)
  }
}
