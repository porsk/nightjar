import { appendFileSync, mkdirSync } from 'node:fs'
import path from 'node:path'

export const resultsDir = path.join(import.meta.dirname, '..', '..', '..', 'perf-results')

export const median = (values: number[]) => {
  const sorted = values.toSorted((a, b) => a - b)
  return sorted[Math.floor(sorted.length / 2)] ?? Number.NaN
}

export const percentile = (values: number[], fraction: number) => {
  const sorted = values.toSorted((a, b) => a - b)
  return sorted[Math.max(0, Math.ceil(sorted.length * fraction) - 1)] ?? Number.NaN
}

/** Time budgets are multiplied by this. Counts, bytes and headers never are. */
export const slackOf = (env: Record<string, string | undefined>) => {
  const slack = Number(env['NIGHTJAR_PERF_SLACK'] ?? 1)
  return Number.isFinite(slack) && slack >= 1 ? slack : 1
}

/** With `report`, a missed time budget is written down but does not fail the run (CI, for now). */
export const timesOnlyReported = (env: Record<string, string | undefined>) =>
  env['NIGHTJAR_PERF_TIMES'] === 'report'

export interface Outcome {
  ac: string
  what: string
  value: number
  budget: number
  unit: 'ms' | 'KB' | 'requests'
  kind: 'time' | 'exact'
  ok: boolean
}

/** Judges a measured value against its budget. Pure, so it can be tested. */
export function judge(
  entry: Omit<Outcome, 'ok'>,
  env: Record<string, string | undefined>,
): Outcome & { blocking: boolean } {
  const budget = entry.kind === 'time' ? entry.budget * slackOf(env) : entry.budget
  const ok = entry.value <= budget
  return {
    ...entry,
    budget,
    ok,
    blocking: !ok && !(entry.kind === 'time' && timesOnlyReported(env)),
  }
}

/** Writes the outcome for the table at the end of the run and tells whether it fails the test. */
export function record(entry: Omit<Outcome, 'ok'>) {
  const outcome = judge(entry, process.env)
  mkdirSync(resultsDir, { recursive: true })
  appendFileSync(path.join(resultsDir, 'results.jsonl'), `${JSON.stringify(outcome)}\n`)
  return outcome
}
