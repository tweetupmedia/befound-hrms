/**
 * Contracts out for signature through Dropbox Sign. Requests are sent in test
 * mode (not legally binding) until DROPBOX_SIGN_TEST_MODE=false.
 */
import { call, configured, env, type IntegrationInfo } from './core'

export const ESIGN: IntegrationInfo = {
  key: 'esign', name: 'Dropbox Sign', does: 'Sends a new hire’s contract for e-signature and files the signed copy in Documents.',
  docs: 'https://developers.hellosign.com/api/signature-request/send',
  env: [
    { name: 'DROPBOX_SIGN_API_KEY', required: true, secret: true, help: 'API key from Dropbox Sign › Settings › API.' },
    { name: 'DROPBOX_SIGN_TEST_MODE', required: false, help: 'Leave unset while testing. Set to false to send legally binding requests.' },
  ],
  mode: () => (testMode() ? 'Test mode: requests are not legally binding' : 'Live: requests are legally binding'),
}

const API = 'https://api.hellosign.com/v3'
export const testMode = () => env('DROPBOX_SIGN_TEST_MODE')?.toLowerCase() !== 'false'
const headers = () => ({ Authorization: `Basic ${Buffer.from(`${env('DROPBOX_SIGN_API_KEY')}:`).toString('base64')}` })

type Req = { signature_request: { signature_request_id: string; is_complete: boolean; is_declined: boolean; has_error: boolean } }

export async function sendForSignature(p: { title: string; signerName: string; signerEmail: string; fileName: string; mimeType: string; data: Uint8Array; message: string }) {
  const form = new FormData()
  form.append('title', p.title)
  form.append('subject', p.title)
  form.append('message', p.message)
  form.append('signers[0][email_address]', p.signerEmail)
  form.append('signers[0][name]', p.signerName)
  form.append('test_mode', testMode() ? '1' : '0')
  form.append('files[0]', new Blob([Buffer.from(p.data)], { type: p.mimeType }), p.fileName)
  const r = await call<Req>('Dropbox Sign', `${API}/signature_request/send`, { method: 'POST', headers: headers(), body: form })
  return r.signature_request.signature_request_id
}

export async function status(id: string) {
  const r = await call<Req>('Dropbox Sign', `${API}/signature_request/${id}`, { headers: headers() })
  const s = r.signature_request
  return s.is_complete ? 'signed' : s.is_declined ? 'declined' : s.has_error ? 'error' : 'waiting'
}

export async function signedPdf(id: string) {
  const res = await call<Response>('Dropbox Sign', `${API}/signature_request/files/${id}?file_type=pdf`, { headers: headers(), raw: true })
  return Buffer.from(await res.arrayBuffer())
}

export async function ping() {
  const r = await call<{ account: { email_address: string } }>('Dropbox Sign', `${API}/account`, { headers: headers() })
  return `Connected as ${r.account.email_address}`
}

export const esignReady = () => configured(ESIGN)
