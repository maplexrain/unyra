/**
 * Display rules for token usage.
 *
 * The three numbers each serve a purpose; do not mix them:
 * - Single reply: this round's last-hop input (= current context occupancy) and hit rate;
 * - Whole conversation: totals accumulated across all replies, and the average hit rate weighted by
 *   input amount (averaging each reply's hit rate directly makes a one-liner weigh the same as one
 *   that read a whole note, which is clearly distorted).
 */
import type { MessageUsage } from '../agent/types'

/** 1234 → 1.2k; 1000000 → 1M; below a thousand, verbatim */
export function formatTokens(n: number): string {
  if (!Number.isFinite(n) || n <= 0) return '0'
  if (n < 1000) return String(Math.round(n))
  if (n < 100_000) return (n / 1000).toFixed(1).replace(/\.0$/, '') + 'k'
  if (n < 1_000_000) return Math.round(n / 1000) + 'k'
  return (n / 1_000_000).toFixed(1).replace(/\.0$/, '') + 'M'
}

export function formatPercent(rate: number): string {
  return Math.round(rate * 100) + '%'
}

/** Hit rate of a single reply; no input means no hit rate */
export function hitRateOf(u: MessageUsage): number | null {
  const total = u.cacheReadTokens + u.cacheMissTokens
  return total > 0 ? u.cacheReadTokens / total : null
}

export interface UsageTotals {
  input: number
  output: number
  cacheRead: number
  cacheMiss: number
  contextTokens: number
  contextWindow: number
  estimated: boolean
  messages: number
}

/** Combine all replies in one conversation into one account */
export function totalUsage(list: MessageUsage[]): UsageTotals | null {
  if (!list.length) return null
  const sum: UsageTotals = {
    input: 0,
    output: 0,
    cacheRead: 0,
    cacheMiss: 0,
    contextTokens: 0,
    contextWindow: 0,
    estimated: false,
    messages: list.length,
  }
  for (const u of list) {
    sum.input += u.totalTokens
    sum.output += u.outputTokens
    sum.cacheRead += u.cacheReadTokens
    sum.cacheMiss += u.cacheMissTokens
    // Context occupancy takes the last reply: that is 'now'
    sum.contextTokens = u.contextTokens
    if (u.contextWindow) sum.contextWindow = u.contextWindow
    sum.estimated = sum.estimated || u.estimated
  }
  return sum
}

/** Weighted average hit rate: hits ÷ input amount */
export function averageHitRate(t: UsageTotals): number | null {
  const total = t.cacheRead + t.cacheMiss
  return total > 0 ? t.cacheRead / total : null
}

/** Context occupancy percentage; null when the window is unknown (UI shows absolute value only) */
export function contextRatio(t: { contextTokens: number; contextWindow: number }): number | null {
  if (!t.contextWindow || t.contextTokens <= 0) return null
  return Math.min(1, t.contextTokens / t.contextWindow)
}
