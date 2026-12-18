/**
 * Alerts for people who need to act: email through Resend and a Slack channel
 * message through an incoming webhook. Each is optional; with neither set,
 * people see their work under Approvals and the bell, as before.
 */
import { call, configured, env, type IntegrationInfo } from './core'

export const EMAIL_ALERTS: IntegrationInfo = {
  key: 'email', name: 'Email alerts (Resend)', does: 'Emails each person who can act when an approval or task is waiting for them, or a step fails.',
  docs: 'https://resend.com/docs/api-reference/emails/send-email',
  env: [
    { name: 'RESEND_API_KEY', required: true, secret: true, help: 'API key from resend.com › API Keys (sending access is enough).' },
    { name: 'ALERT_EMAIL_FROM', required: true, help: 'Sender, e.g. "Befound <alerts@yourcompany.com>", on a domain verified in Resend.' },
    { name: 'APP_URL', required: false, help: 'Your Befound address, e.g. https://hr.yourcompany.com, so alerts link to the step.' },
  ],
}

export const SLACK_ALERTS: IntegrationInfo = {
  key: 'slack_alerts', name: 'Slack alerts', does: 'Posts waiting approvals, tasks and failed steps to one Slack channel.',
  docs: 'https://api.slack.com/messaging/webhooks',
  env: [
    { name: 'SLACK_ALERT_WEBHOOK_URL', required: true, secret: true, help: 'Incoming webhook URL for the channel (Slack › Apps › Incoming Webhooks).' },
    { name: 'APP_URL', required: false, help: 'Your Befound address, so messages link to the step.' },
  ],
}

export const emailReady = () => configured(EMAIL_ALERTS)
export const slackAlertsReady = () => configured(SLACK_ALERTS)
export const appUrl = (path = '') => (env('APP_URL')?.replace(/\/$/, '') ?? '') + path

export async function sendEmail(to: string[], subject: string, text: string) {
  if (!to.length) return
  await call('Resend', 'https://api.resend.com/emails', {
    method: 'POST',
    headers: { Authorization: `Bearer ${env('RESEND_API_KEY')}`, 'content-type': 'application/json' },
    body: JSON.stringify({ from: env('ALERT_EMAIL_FROM'), to, subject, text }),
  })
}

export async function postSlack(text: string) {
  await call('Slack webhook', env('SLACK_ALERT_WEBHOOK_URL')!, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ text }) })
}

export async function pingEmail() {
  const from = env('ALERT_EMAIL_FROM')!
  const addr = from.match(/<([^>]+)>/)?.[1] ?? from
  await sendEmail([addr], 'Befound test alert', 'Email alerts from Befound are working.')
  return `Sent a test email to ${addr}.`
}

export async function pingSlack() {
  await postSlack('Befound test alert: Slack alerts are working.')
  return 'Posted a test message to the channel.'
}
