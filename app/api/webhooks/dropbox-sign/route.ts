import { createHmac, timingSafeEqual } from 'node:crypto'
import { db } from '@/lib/db'
import { env } from '@/lib/integrations/core'
import { runStepNow } from '@/lib/workflow/engine'

/**
 * Dropbox Sign events. Set this URL (https://<your app>/api/webhooks/dropbox-sign)
 * as the account callback in Dropbox Sign › API settings. Every event is checked
 * against DROPBOX_SIGN_API_KEY (event_hash = HMAC-SHA256 of event_time + event_type);
 * when everyone has signed, the onboarding contract step runs straight away and
 * files the signed PDF.
 */
export const dynamic = 'force-dynamic'
const ACK = 'Hello API Event Received'

type Payload = { event?: { event_time?: string; event_type?: string; event_hash?: string }; signature_request?: { signature_request_id?: string } }

export async function POST(req: Request) {
  const key = env('DROPBOX_SIGN_API_KEY')
  if (!key) return new Response('Dropbox Sign isn’t connected.', { status: 503 })
  let p: Payload
  try {
    const type = req.headers.get('content-type') ?? ''
    if (type.includes('application/json')) p = await req.json()
    else p = JSON.parse(String((await req.formData()).get('json') ?? '{}'))
  } catch { return new Response('Bad payload', { status: 400 }) }
  const ev = p.event
  if (!ev?.event_time || !ev.event_type || !ev.event_hash) return new Response('Bad payload', { status: 400 })
  const want = Buffer.from(createHmac('sha256', key).update(ev.event_time + ev.event_type).digest('hex'))
  const got = Buffer.from(ev.event_hash)
  if (want.length !== got.length || !timingSafeEqual(want, got)) return new Response('Bad signature', { status: 401 })

  const id = p.signature_request?.signature_request_id
  if (id && ['signature_request_all_signed', 'signature_request_declined', 'signature_request_canceled'].includes(ev.event_type)) {
    const link = await db.externalLink.findFirst({ where: { system: 'esign', purpose: 'contract', externalId: id } })
    if (link) {
      const run = await db.workflowRun.findFirst({ where: { kind: 'ONBOARDING', employeeId: link.entityId, status: 'RUNNING' } })
      if (run) await runStepNow(run.id, 'contract')
    }
  }
  return new Response(ACK, { status: 200, headers: { 'content-type': 'text/plain' } })
}
