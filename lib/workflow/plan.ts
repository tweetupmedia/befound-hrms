/** Pure scheduling rules for the workflow engine (no database), so they can be unit tested. */

export type StepState = { key: string; status: 'PENDING' | 'WAITING' | 'DONE' | 'SKIPPED' | 'DECLINED' | 'FAILED'; after: string[] }

const settled = (s: StepState['status']) => s === 'DONE' || s === 'SKIPPED'

/** Steps that can start now: still pending, and everything they wait on is done or skipped. */
export function readySteps(steps: StepState[]): string[] {
  const byKey = new Map(steps.map((s) => [s.key, s]))
  return steps
    .filter((s) => s.status === 'PENDING' && s.after.every((k) => { const d = byKey.get(k); return !d || settled(d.status) }))
    .map((s) => s.key)
}

export function isComplete(steps: StepState[]): boolean {
  return steps.length > 0 && steps.every((s) => settled(s.status))
}

/**
 * Fill in dependencies: a step without `after` waits for the step before it;
 * `after: []` means it can start straight away. Unknown keys are rejected.
 */
export function resolveAfter<T extends { key: string; after?: string[] }>(defs: T[]): (T & { after: string[] })[] {
  const keys = new Set(defs.map((d) => d.key))
  return defs.map((d, i) => {
    const after = d.after ?? (i > 0 ? [defs[i - 1].key] : [])
    for (const k of after) if (!keys.has(k)) throw new Error(`Step ${d.key} waits on unknown step ${k}`)
    return { ...d, after }
  })
}
