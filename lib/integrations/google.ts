/**
 * Google Workspace accounts through the Admin SDK Directory API, using a
 * service account with domain-wide delegation that acts as a Workspace admin.
 * New accounts get a random password and must change it at first sign-in;
 * leavers are suspended (not deleted), so mail and files stay for handover.
 */
import { createSign, randomBytes } from 'node:crypto'
import { call, configured, env, IntegrationError, type IntegrationInfo } from './core'

export const GOOGLE: IntegrationInfo = {
  key: 'google', name: 'Google Workspace', does: 'Creates accounts for new hires and suspends them on a leaver’s last day.',
  docs: 'https://developers.google.com/admin-sdk/directory/v1/guides/delegation',
  env: [
    { name: 'GOOGLE_SERVICE_ACCOUNT_EMAIL', required: true, help: 'The service account’s email (client_email in its JSON key).' },
    { name: 'GOOGLE_SERVICE_ACCOUNT_KEY', required: true, secret: true, help: 'Its private key (private_key in the JSON key), with \\n for line breaks.' },
    { name: 'GOOGLE_ADMIN_EMAIL', required: true, help: 'A Workspace admin the service account acts as.' },
    { name: 'GOOGLE_DOMAIN', required: true, help: 'Your Workspace domain, e.g. befound.com. Only emails on it get accounts.' },
  ],
}

const SCOPE = 'https://www.googleapis.com/auth/admin.directory.user'
const API = 'https://admin.googleapis.com/admin/directory/v1/users'
let cached: { token: string; exp: number } | null = null

const b64 = (v: string | Buffer) => Buffer.from(v).toString('base64url')

export function signJwt(claims: Record<string, unknown>, privateKey: string) {
  const head = b64(JSON.stringify({ alg: 'RS256', typ: 'JWT' }))
  const body = b64(JSON.stringify(claims))
  const sig = createSign('RSA-SHA256').update(`${head}.${body}`).sign(privateKey.replace(/\\n/g, '\n'))
  return `${head}.${body}.${b64(sig)}`
}

async function token() {
  if (cached && cached.exp > Date.now() + 60_000) return cached.token
  const now = Math.floor(Date.now() / 1000)
  const assertion = signJwt({ iss: env('GOOGLE_SERVICE_ACCOUNT_EMAIL'), sub: env('GOOGLE_ADMIN_EMAIL'), scope: SCOPE, aud: 'https://oauth2.googleapis.com/token', iat: now, exp: now + 3600 }, env('GOOGLE_SERVICE_ACCOUNT_KEY')!)
  const r = await call<{ access_token: string; expires_in: number }>('Google sign-in', 'https://oauth2.googleapis.com/token', {
    method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion }),
  })
  cached = { token: r.access_token, exp: Date.now() + r.expires_in * 1000 }
  return r.access_token
}
const auth = async () => ({ Authorization: `Bearer ${await token()}`, 'Content-Type': 'application/json' })

export const onDomain = (email: string) => email.toLowerCase().endsWith('@' + (env('GOOGLE_DOMAIN') ?? '').toLowerCase())

export async function createUser(p: { name: string; email: string }): Promise<{ id: string; created: boolean }> {
  if (!onDomain(p.email)) throw new IntegrationError(`${p.email} isn’t on ${env('GOOGLE_DOMAIN')}. Change their work email first.`)
  const headers = await auth()
  try {
    const u = await call<{ id: string; suspended?: boolean }>('Google Workspace', `${API}/${encodeURIComponent(p.email)}`, { headers })
    if (u.suspended) await call('Google Workspace', `${API}/${u.id}`, { method: 'PUT', headers, body: JSON.stringify({ suspended: false }) })
    return { id: u.id, created: false }
  } catch (e) {
    if (!(e instanceof IntegrationError) || !/ 404/.test(e.message)) throw e
  }
  const [givenName, ...rest] = p.name.trim().split(/\s+/)
  const u = await call<{ id: string }>('Google Workspace', API, {
    method: 'POST', headers,
    body: JSON.stringify({ primaryEmail: p.email, name: { givenName, familyName: rest.join(' ') || givenName }, password: randomBytes(24).toString('base64url'), changePasswordAtNextLogin: true }),
  })
  return { id: u.id, created: true }
}

export async function suspendUser(idOrEmail: string) {
  await call('Google Workspace', `${API}/${encodeURIComponent(idOrEmail)}`, { method: 'PUT', headers: await auth(), body: JSON.stringify({ suspended: true }) })
}

export async function ping() {
  await call('Google Workspace', `${API}?domain=${encodeURIComponent(env('GOOGLE_DOMAIN')!)}&maxResults=1`, { headers: await auth() })
  return `Connected to ${env('GOOGLE_DOMAIN')}`
}

export const googleReady = () => configured(GOOGLE)
