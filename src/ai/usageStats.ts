/**
 * Pure aggregation over the usage ledger: filtering, daily bucketing, grouping by model /
 * purpose, sorting.
 *
 * Kept in its own module rather than inside UsagePanel: these are all pure functions that unit
 * tests can pin down — the hit-rate definition (cacheRead / input; no input means 'no data',
 * not 0%), zero-filling daily buckets, splitting input into 'cache hit + recomputed'. Getting
 * these wrong only shows up as one slightly taller bar on screen, and nobody can tell where the
 * problem is.
 */

import type { UsageRecord } from './usageLog'
import type { UsagePurpose } from './types'

/** The four filter dimensions of the usage page; null = do not filter on this dimension */
export interface UsageFilter {
  /** Only entries after this instant (epoch ms); null = all */
  since: number | null
  providerId: string | null
  model: string | null
  purpose: UsagePurpose | null
}

export function filterRecords(records: UsageRecord[], f: UsageFilter): UsageRecord[] {
  return records.filter(
    (r) =>
      (f.since === null || r.ts >= f.since) &&
      (f.providerId === null || r.providerId === f.providerId) &&
      (f.model === null || r.model === f.model) &&
      (f.purpose === null || r.purpose === f.purpose),
  )
}

export interface UsageTotals {
  requests: number
  input: number
  output: number
  cacheRead: number
  cacheWrite: number
  /** input + output (the ledger has no separate total; added on display) */
  tokens: number
  /** cacheRead / input; null when there is no input at all — 'no data' and 'zero hits' are different things */
  hitRate: number | null
  ms: number
  /** Request count whose token counts are locally estimated (the UI shows an 'approx.' hint) */
  estimated: number
}

export function totalsOf(records: UsageRecord[]): UsageTotals {
  const t: UsageTotals = {
    requests: 0,
    input: 0,
    output: 0,
    cacheRead: 0,
    cacheWrite: 0,
    tokens: 0,
    hitRate: null,
    ms: 0,
    estimated: 0,
  }
  for (const r of records) {
    t.requests++
    t.input += r.input
    t.output += r.output
    t.cacheRead += r.cacheRead
    t.cacheWrite += r.cacheWrite
    t.tokens += r.input + r.output
    t.ms += r.ms
    if (r.estimated) t.estimated++
  }
  t.hitRate = t.input > 0 ? Math.min(1, Math.max(0, t.cacheRead / t.input)) : null
  return t
}

/** Local-timezone yyyy-mm-dd: the key for daily bucketing (shown as M-d on screen) */
export function dayKeyOf(ts: number): string {
  const d = new Date(ts)
  const p = (n: number): string => (n < 10 ? '0' + n : String(n))
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`
}

export interface DayBucket {
  day: string
  /** The portion of input served from cache */
  cacheRead: number
  /** The portion of input recomputed at full price (input − cacheRead, clamped to 0: some gateways send self-contradictory frames) */
  inputFresh: number
  output: number
}

/**
 * Bucket by day. When days is non-empty: zero-fill backward from today as the endpoint
 * (today included) — a 'last 7 days' chart should have 7 bars, days with no data are 0-height
 * rather than missing; when days is null ('all'): list only days that have data, ascending by
 * date, and the date span may be large.
 */
export function dailyBuckets(records: UsageRecord[], days: number | null, now: number): DayBucket[] {
  const map = new Map<string, DayBucket>()
  for (const r of records) {
    const key = dayKeyOf(r.ts)
    const b = map.get(key) ?? { day: key, cacheRead: 0, inputFresh: 0, output: 0 }
    b.cacheRead += r.cacheRead
    b.inputFresh += Math.max(0, r.input - r.cacheRead)
    b.output += r.output
    map.set(key, b)
  }
  if (days === null) {
    return [...map.values()].sort((a, b) => (a.day < b.day ? -1 : 1))
  }
  const DAY = 86_400_000
  const start = new Date(now)
  start.setHours(0, 0, 0, 0)
  const out: DayBucket[] = []
  for (let i = days - 1; i >= 0; i--) {
    const day = dayKeyOf(start.getTime() - i * DAY)
    out.push(map.get(day) ?? { day, cacheRead: 0, inputFresh: 0, output: 0 })
  }
  return out
}

/** One row grouped by model (the same model from the same provider counts as one row) */
export interface ModelRow {
  providerId: string
  provider: string
  model: string
  requests: number
  input: number
  output: number
  cacheRead: number
  cacheWrite: number
  tokens: number
  hitRate: number | null
  ms: number
}

export function byModel(records: UsageRecord[]): ModelRow[] {
  const map = new Map<string, ModelRow>()
  for (const r of records) {
    const key = r.providerId + '\u0000' + r.model
    const row =
      map.get(key) ??
      ({
        providerId: r.providerId,
        provider: r.provider,
        model: r.model,
        requests: 0,
        input: 0,
        output: 0,
        cacheRead: 0,
        cacheWrite: 0,
        tokens: 0,
        hitRate: null,
        ms: 0,
      } satisfies ModelRow)
    row.requests++
    row.input += r.input
    row.output += r.output
    row.cacheRead += r.cacheRead
    row.cacheWrite += r.cacheWrite
    row.tokens += r.input + r.output
    row.ms += r.ms
    map.set(key, row)
  }
  const rows = [...map.values()]
  for (const row of rows) row.hitRate = row.input > 0 ? Math.min(1, Math.max(0, row.cacheRead / row.input)) : null
  return rows
}

export type ModelSortKey = 'model' | 'requests' | 'input' | 'output' | 'tokens' | 'hitRate' | 'ms'

/** Sort order for header clicks. dir=1 ascending, -1 descending; original order is preserved on tied keys (Array.sort is stable) */
export function sortModelRows(rows: ModelRow[], key: ModelSortKey, dir: 1 | -1): ModelRow[] {
  const cmp = (a: ModelRow, b: ModelRow): number => {
    if (key === 'model') return a.model.localeCompare(b.model) * dir
    const av = a[key] ?? 0
    const bv = b[key] ?? 0
    return (av - bv) * dir
  }
  return [...rows].sort(cmp)
}

/** Grouped by purpose (descending total tokens): there are only seven purposes, fitting one row of small bars */
export function byPurpose(records: UsageRecord[]): Array<{ purpose: UsagePurpose; requests: number; tokens: number }> {
  const map = new Map<UsagePurpose, { purpose: UsagePurpose; requests: number; tokens: number }>()
  for (const r of records) {
    const row = map.get(r.purpose) ?? { purpose: r.purpose, requests: 0, tokens: 0 }
    row.requests++
    row.tokens += r.input + r.output
    map.set(r.purpose, row)
  }
  return [...map.values()].sort((a, b) => b.tokens - a.tokens)
}
