/**
 * Generic api bookkeeping: log one entry per call, normalize undefined returns to a success
 * receipt, detect structured failures, and attach synchronous __help based on a supplied catalog.
 * No business api names or global registry are known here.
 */
import type { MessageImage } from '../../types'
import { MAX_LOGGED_CALLS, MAX_RESULT_CHARS } from '../limits'
import type { SandboxCall } from '../types/core'
import type { ExecuteApiCatalog } from './contract'

/** Trim a model-facing result to the per-call cap instead of bouncing a 413 back. */
export function clip(text: string, limit = MAX_RESULT_CHARS): string {
  if (text.length <= limit) return text
  return (
    text.slice(0, limit) +
    '\n…(result too long, truncated: ' +
    text.length +
    ' chars total, per-call limit ' +
    limit +
    '; not persisted — narrow your query or read in chunks)'
  )
}

function isFailedValue(v: unknown): boolean {
  if (!v || typeof v !== 'object') return false
  const r = v as { ok?: unknown; error?: unknown }
  return r.ok === false || typeof r.error === 'string'
}

/** Image references carried in the api return value. */
export function imagesOf(value: unknown): MessageImage[] {
  if (!value || typeof value !== 'object') return []
  const imgs = (value as { images?: unknown }).images
  return Array.isArray(imgs) ? (imgs as MessageImage[]) : []
}

/** Minimal return contract for all execute apis: no undefined receipt allowed. */
export function apiResultOf(name: string, value: unknown): unknown {
  if (value === undefined) {
    return { ok: true, api: name, message: 'Call completed (this api has no extra return value)' }
  }
  return value
}

function markFailed(record: SandboxCall, value: unknown): void {
  if (!isFailedValue(value)) return
  record.ok = false
  const v = value as { content?: unknown; error?: unknown }
  const text =
    typeof v.error === 'string' && v.error.trim()
      ? v.error
      : typeof v.content === 'string' && v.content.trim()
        ? v.content
        : ''
  if (text) record.message = text.replace(/\s+/g, ' ').trim().slice(0, 300)
}

/** Wrap one api method with bookkeeping + documentation lookup from `catalog`. */
export function wrapApiWithCatalog(
  api: Record<string, unknown>,
  name: string,
  fn: (args: unknown[]) => unknown,
  log: SandboxCall[],
  catalog: ExecuteApiCatalog,
): void {
  if (!catalog.apiDocOf(name)) {
    throw new Error('[sandbox] api not registered in the execute API catalog: ' + name)
  }
  const wrapped = (...args: unknown[]): unknown => {
    const startedAt = Date.now()
    const record: SandboxCall = { name, ok: true, at: startedAt }
    if (log.length < MAX_LOGGED_CALLS) log.push(record)
    try {
      const value = fn(args)
      if (value instanceof Promise) {
        return value.then(
          (settled) => {
            record.ms = Math.max(0, Date.now() - startedAt)
            const result = apiResultOf(name, settled)
            markFailed(record, result)
            return result
          },
          (err: unknown) => {
            record.ms = Math.max(0, Date.now() - startedAt)
            record.ok = false
            record.message = err instanceof Error ? err.message : 'api call failed'
            return { ok: false, error: record.message }
          },
        )
      }
      record.ms = Math.max(0, Date.now() - startedAt)
      const result = apiResultOf(name, value)
      markFailed(record, result)
      return result
    } catch (err) {
      record.ms = Math.max(0, Date.now() - startedAt)
      record.ok = false
      record.message = err instanceof Error ? err.message : 'api call failed'
      return { ok: false, error: record.message }
    }
  }
  ;(wrapped as unknown as { __help: () => string }).__help = () => catalog.renderApiHelp(name)
  const segs = name.split('.')
  if (segs.length === 1) {
    api[name] = wrapped
    return
  }
  let cur = api
  for (let i = 0; i < segs.length - 1; i++) {
    const k = segs[i]
    cur = ((cur[k] as Record<string, unknown>) || (cur[k] = {})) as Record<string, unknown>
  }
  const groupKey = segs[0]
  const group = api[groupKey] as Record<string, unknown>
  if (group && typeof group.__help !== 'function') {
    ;(group as unknown as { __help: () => string }).__help = () => catalog.renderGroupHelp(groupKey)
  }
  cur[segs[segs.length - 1]] = wrapped
}
