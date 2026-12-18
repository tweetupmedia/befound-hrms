import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { generateKeyPairSync, createVerify } from 'node:crypto'
import { configured, missing, notConnected, stableUuid } from '../lib/integrations/core'
import { GOOGLE, createUser, signJwt } from '../lib/integrations/google'
import { WISE, pay } from '../lib/integrations/wise'
import { ESIGN, testMode } from '../lib/integrations/esign'

const KEYS = ['GOOGLE_SERVICE_ACCOUNT_EMAIL', 'GOOGLE_SERVICE_ACCOUNT_KEY', 'GOOGLE_ADMIN_EMAIL', 'GOOGLE_DOMAIN', 'WISE_API_TOKEN', 'WISE_PROFILE_ID', 'WISE_AUTO_FUND', 'WISE_ENV', 'DROPBOX_SIGN_API_KEY', 'DROPBOX_SIGN_TEST_MODE']
const saved: Record<string, string | undefined> = {}
type Call = { url: string; method: string; body: unknown }
let calls: Call[] = []

function mockFetch(reply: (c: Call) => unknown) {
  vi.stubGlobal('fetch', vi.fn(async (url: string, init: RequestInit = {}) => {
    const body = typeof init.body === 'string' ? (() => { try { return JSON.parse(init.body as string) } catch { return init.body } })() : init.body
    const c = { url, method: init.method ?? 'GET', body }
    calls.push(c)
    const r = reply(c)
    if (r instanceof Response) return r
    return new Response(JSON.stringify(r), { status: 200 })
  }))
}

beforeEach(() => { for (const k of KEYS) { saved[k] = process.env[k]; delete process.env[k] } calls = [] })
afterEach(() => { for (const k of KEYS) { if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k] } vi.unstubAllGlobals() })

describe('integration setup', () => {
  it('reports exactly which keys are missing', () => {
    expect(configured(GOOGLE)).toBe(false)
    expect(missing(GOOGLE)).toEqual(['GOOGLE_SERVICE_ACCOUNT_EMAIL', 'GOOGLE_SERVICE_ACCOUNT_KEY', 'GOOGLE_ADMIN_EMAIL', 'GOOGLE_DOMAIN'])
    process.env.WISE_API_TOKEN = 't'; process.env.WISE_PROFILE_ID = '1'
    expect(configured(WISE)).toBe(true)
    expect(notConnected(ESIGN, 'nothing was sent')).toContain('DROPBOX_SIGN_API_KEY')
  })
  it('keeps e-signature in test mode unless told otherwise', () => {
    expect(testMode()).toBe(true)
    process.env.DROPBOX_SIGN_TEST_MODE = 'false'
    expect(testMode()).toBe(false)
  })
  it('makes stable, valid-looking UUIDs for idempotent payments', () => {
    expect(stableUuid('a')).toBe(stableUuid('a'))
    expect(stableUuid('a')).not.toBe(stableUuid('b'))
    expect(stableUuid('a')).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-a[0-9a-f]{3}-[0-9a-f]{12}$/)
  })
})

describe('Google Workspace', () => {
  const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 })
  const pem = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString()

  it('signs a verifiable service-account JWT', () => {
    const jwt = signJwt({ iss: 'sa@x', sub: 'admin@x' }, pem.replace(/\n/g, '\\n'))
    const [h, b, sig] = jwt.split('.')
    expect(createVerify('RSA-SHA256').update(`${h}.${b}`).verify(publicKey, Buffer.from(sig, 'base64url'))).toBe(true)
    expect(JSON.parse(Buffer.from(b, 'base64url').toString())).toMatchObject({ sub: 'admin@x' })
  })

  it('creates a user on the domain when none exists, and refuses other domains', async () => {
    Object.assign(process.env, { GOOGLE_SERVICE_ACCOUNT_EMAIL: 'sa@proj.iam', GOOGLE_SERVICE_ACCOUNT_KEY: pem, GOOGLE_ADMIN_EMAIL: 'admin@befound.test', GOOGLE_DOMAIN: 'befound.test' })
    mockFetch((c) => {
      if (c.url.includes('oauth2')) return { access_token: 'tok', expires_in: 3600 }
      if (c.method === 'GET') return new Response('{"error":"not found"}', { status: 404 })
      return { id: 'g123' }
    })
    await expect(createUser({ name: 'Ada Lovelace', email: 'ada@elsewhere.test' })).rejects.toThrow(/isn’t on befound.test/)
    const r = await createUser({ name: 'Ada King Lovelace', email: 'ada@befound.test' })
    expect(r).toEqual({ id: 'g123', created: true })
    const post = calls.find((c) => c.method === 'POST' && c.url.endsWith('/users'))!
    expect(post.body).toMatchObject({ primaryEmail: 'ada@befound.test', name: { givenName: 'Ada', familyName: 'King Lovelace' }, changePasswordAtNextLogin: true })
  })
})

describe('Wise', () => {
  it('creates a transfer from the balance and leaves funding to a person by default', async () => {
    Object.assign(process.env, { WISE_API_TOKEN: 't', WISE_PROFILE_ID: '42' })
    mockFetch((c) => (c.url.includes('/quotes') ? { id: 'q-1' } : c.url.endsWith('/v1/transfers') ? { id: 777 } : { currency: 'eur' }))
    const r = await pay({ key: 'bill:1', recipientId: '555', sourceAmount: 100, reference: 'Befound INV-1' })
    expect(r).toMatchObject({ transferId: '777', status: 'awaiting_funding' })
    expect(calls.map((c) => c.url)).toEqual([
      'https://api.sandbox.transferwise.tech/v1/accounts/555',
      'https://api.sandbox.transferwise.tech/v3/profiles/42/quotes',
      'https://api.sandbox.transferwise.tech/v1/transfers',
    ])
    expect(calls[2].body).toMatchObject({ targetAccount: 555, quoteUuid: 'q-1', customerTransactionId: stableUuid('bill:1') })
  })
  it('funds from the balance in production only when asked', async () => {
    Object.assign(process.env, { WISE_API_TOKEN: 't', WISE_PROFILE_ID: '42', WISE_ENV: 'production', WISE_AUTO_FUND: 'true' })
    mockFetch((c) => (c.url.includes('/quotes') ? { id: 'q' } : c.url.endsWith('/v1/transfers') ? { id: 9 } : c.url.endsWith('/payments') ? { status: 'COMPLETED' } : {}))
    const r = await pay({ key: 'k', recipientId: '1', targetAmount: 50, targetCurrency: 'EUR', reference: 'x' })
    expect(r.status).toBe('funded')
    expect(calls.at(-1)!.url).toBe('https://api.wise.com/v3/profiles/42/transfers/9/payments')
  })
})
