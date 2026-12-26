import type { MessageUsage, WorkContextPressure, WorkRunResult, WorkSession, WorkUsageTotals } from '../types'
import { WORK_CONTEXT_LIMIT } from './context'
import type { WorkRunOutcome } from './runner'

/** Completed runs + the currently running run's live usage. */
export function addUsageTotals(base: WorkUsageTotals | undefined, usage: MessageUsage | null | undefined): WorkUsageTotals | undefined {
  if (!usage) return base
  const b = base ?? { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheMissTokens: 0, requests: 0, estimated: false }
  return {
    inputTokens: b.inputTokens + usage.totalTokens,
    outputTokens: b.outputTokens + usage.outputTokens,
    cacheReadTokens: b.cacheReadTokens + usage.cacheReadTokens,
    cacheMissTokens: b.cacheMissTokens + usage.cacheMissTokens,
    requests: b.requests + 1,
    estimated: b.estimated || usage.estimated,
  }
}

export function combinedUsageTotals(w: WorkSession): WorkUsageTotals | undefined {
  return addUsageTotals(w.usageTotals, w.runUsage)
}

/**
 * Coarse reuse band. Four levels are enough for a prompt decision: `watch` is the point where a
 * new long stage should start elsewhere; `high` should only receive a short continuation; `full`
 * is the hard recycle boundary.
 */
export function workContextPressure(contextTokens: number, limit = WORK_CONTEXT_LIMIT): WorkContextPressure {
  if (limit <= 0) return 'low'
  const ratio = contextTokens / limit
  if (ratio >= 1) return 'full'
  if (ratio >= 0.7) return 'high'
  if (ratio >= 0.5) return 'watch'
  return 'low'
}

/** Persisted run shape; empty runs must not look like a normal `idle` completion. */
export function workRunResult(
  outcome: WorkRunOutcome,
  opts: { parked: boolean; stopped: boolean },
): WorkRunResult {
  if (opts.parked) return 'paused'
  if (opts.stopped) return 'stopped'
  if (outcome.status !== 'complete') return outcome.status
  const hasText = outcome.parts.some((part) => part.type === 'text' && part.text.trim().length > 0)
  const hasTool = outcome.parts.some((part) => part.type === 'tool')
  if (outcome.delivery?.trim() || hasText) return 'complete'
  return hasTool ? 'tool-only' : 'no-output'
}