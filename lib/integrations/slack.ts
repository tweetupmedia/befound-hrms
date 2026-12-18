/**
 * Slack accounts through the SCIM API (Slack Business+ or Enterprise Grid).
 * The token is an admin user token with the `admin` scope from a Slack app
 * an org admin installed.
 */
import { call, configured, env, type IntegrationInfo } from './core'

export const SLACK: IntegrationInfo = {
  key: 'slack', name: 'Slack', does: 'Creates Slack accounts for new hires and deactivates them on a leaver’s last day. Needs a Business+ or Enterprise Grid plan.',
  docs: 'https://docs.slack.dev/admins/scim-api',
  env: [{ name: 'SLACK_SCIM_TOKEN', required: true, secret: true, help: 'Admin user token (xoxp-…) with the admin scope.' }],
}

const API = 'https://api.slack.com/scim/v2/Users'
const headers = () => ({ Authorization: `Bearer ${env('SLACK_SCIM_TOKEN')}`, 'Content-Type': 'application/json' })
type ScimUser = { id: string; active: boolean }

async function byEmail(email: string) {
  const r = await call<{ Resources?: ScimUser[] }>('Slack', `${API}?filter=${encodeURIComponent(`email eq "${email}"`)}`, { headers: headers() })
  return r.Resources?.[0] ?? null
}

export async function createUser(p: { name: string; email: string }): Promise<{ id: string; created: boolean }> {
  const found = await byEmail(p.email)
  if (found) {
    if (!found.active) await call('Slack', `${API}/${found.id}`, { method: 'PATCH', headers: headers(), body: JSON.stringify({ schemas: ['urn:ietf:params:scim:api:messages:2.0:PatchOp'], Operations: [{ op: 'replace', path: 'active', value: true }] }) })
    return { id: found.id, created: false }
  }
  const [givenName, ...rest] = p.name.trim().split(/\s+/)
  const u = await call<ScimUser>('Slack', API, {
    method: 'POST', headers: headers(),
    body: JSON.stringify({
      schemas: ['urn:ietf:params:scim:schemas:core:2.0:User'],
      userName: p.email.split('@')[0].replace(/[^a-z0-9._-]/gi, '').toLowerCase().slice(0, 21) || 'newhire',
      displayName: p.name, name: { givenName, familyName: rest.join(' ') },
      emails: [{ value: p.email, primary: true }],
    }),
  })
  return { id: u.id, created: true }
}

export async function deactivateUser(id: string) {
  await call('Slack', `${API}/${id}`, { method: 'DELETE', headers: headers() })
}

export async function ping() {
  await call('Slack', `${API}?count=1`, { headers: headers() })
  return 'Connected'
}

export const slackReady = () => configured(SLACK)
