/**
 * Tell people when something is waiting for them. Called by the workflow engine
 * when an approval or task starts waiting, or a step fails. Sends at most once
 * per step and reason, never blocks or breaks the workflow, and does nothing
 * when no alert channel is connected.
 */
import { db } from './db'
import { audit, SYSTEM } from './audit'
import { appUrl, emailReady, postSlack, sendEmail, slackAlertsReady } from './integrations/alerts'
import { findLink, saveLink } from './integrations/core'
import { canAct } from './workflow/engine'

export async function notifyStep(stepId: string, reason: 'waiting' | 'failed') {
  const email = emailReady(), slack = slackAlertsReady()
  if (!email && !slack) return
  try {
    const key = { system: 'alert', entityType: 'WorkflowStep', entityId: stepId, purpose: reason }
    if (await findLink(key)) return
    const step = await db.workflowStep.findUnique({ where: { id: stepId }, include: { run: { include: { employee: { select: { managerId: true } } } } } })
    if (!step) return
    const users = await db.user.findMany({ where: { disabled: false }, select: { id: true, name: true, email: true, role: true, grants: true, employeeId: true } })
    const who = []
    for (const u of users) if ((await canAct(u, step, step.run)).ok) who.push(u)
    const link = appUrl(`/workflows/${step.runId}`)
    const verb = reason === 'failed' ? 'Needs a look (a step failed)' : step.mode === 'APPROVAL' ? 'Waiting for your approval' : 'Waiting for you'
    const lines = [`${verb}: ${step.title}`, `Workflow: ${step.run.title}`, step.note ? `Note: ${step.note}` : '', link ? `Open: ${link}` : 'Open Befound › Approvals.'].filter(Boolean)
    const sent: string[] = []
    if (email && who.length) { await sendEmail(who.map((u) => u.email), `${verb}: ${step.title}`, lines.join('\n')); sent.push(`email to ${who.length}`) }
    if (slack) { await postSlack(`*${verb}*: ${step.title}\n${step.run.title}${who.length ? `\nCan act: ${who.map((u) => u.name).join(', ')}` : ''}${link ? `\n<${link}|Open in Befound>` : ''}`); sent.push('Slack') }
    await saveLink(key, 'sent', 'sent', { sent })
  } catch (e) {
    await audit({ actor: SYSTEM, action: 'alert.failed', entityType: 'WorkflowStep', entityId: stepId, summary: `Couldn’t send an alert: ${e instanceof Error ? e.message : e}` }).catch(() => {})
  }
}
