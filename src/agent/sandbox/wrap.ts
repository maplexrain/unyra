/**
 * Bookkeeping wrapper for api methods: the one piece of assembly logic extracted from api.ts —
 * nodeObject (node object channel) also registers apis, sharing the same bookkeeping and
 * failure detection; keeping it in api.ts would create a circular reference, so it is a
 * standalone file.
 */
import type { MessageImage } from '../types'
import { renderApiHelp, renderGroupHelp, apiDocOf } from './apiRegistry'
import { MAX_LOGGED_CALLS } from './limits'
import type { SandboxCall } from './types'

/**
 * How api failures are expressed: structural failures always return { ok:false, error } as a
 * value to the model, avoiding an exception that crashes other calls in the same batch.
 */
function isFailedValue(v: unknown): boolean {
  if (!v || typeof v !== 'object') return false
  const r = v as { ok?: unknown; error?: unknown }
  return r.ok === false || typeof r.error === 'string'
}

/** Image references carried in the api return value (e.g. the image attached to a view / screenshot api): see the note on AgentToolResult.images */
export function imagesOf(value: unknown): MessageImage[] {
  if (!value || typeof value !== 'object') return []
  const imgs = (value as { images?: unknown }).images
  return Array.isArray(imgs) ? (imgs as MessageImage[]) : []
}

/**
 * Minimal return contract for all execute apis: **no undefined receipt allowed**.
 *
 * When a write operation gives no return value, the model cannot see "whether it succeeded",
 * and resends the same action several times (that is how duplicate chat.send sends happen).
 * Here a success receipt is supplied uniformly; the concrete api should still return an
 * informative result such as { ok:true, id/... } when possible.
 */
export function apiResultOf(name: string, value: unknown): unknown {
  if (value === undefined) {
    return { ok: true, api: name, message: 'Call completed (this api has no extra return value)' }
  }
  return value
}

/**
 * Did this call fail — if so, record that sentence in the record (for the list at the top of
 * the result). Both `{ok:false}` and `{error}` spellings are recognized, see isFailedValue.
 */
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
  // Fold to one line then truncate: this sentence goes into the list at the top of the result; too long and it crowds out other calls
  if (text) record.message = text.replace(/\s+/g, ' ').trim().slice(0, 300)
}

/** Wrap a tool action into an api method: log one entry per call, convert exceptions into a structured failure return, and keep the batch orchestration from blowing up */
export function wrapApi(api: Record<string, unknown>, name: string, fn: (args: unknown[]) => unknown, log: SandboxCall[]) {
  /*
   * The registry is the single entry point: an unregistered name must not appear in the sandbox.
   * This check blows up at the buildApi stage, rather than halfway through the model's call,
   * when "there is this api but nobody knows how to use it" is discovered.
   */
  if (!apiDocOf(name)) {
    throw new Error('[sandbox] api not registered in apiRegistry: ' + name + ' (add signature, usage, and example in apiRegistry.ts first)')
  }
  const wrapped = (...args: unknown[]): unknown => {
    const startedAt = Date.now()
    const record: SandboxCall = { name, ok: true, at: startedAt }
    if (log.length < MAX_LOGGED_CALLS) log.push(record)
    try {
      const value = fn(args)
      // Async api:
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
  // The host side (tests / super-document bridge) also mounts a synchronous help; the real sandbox mounts it again via sandboxRuntime
  ;(wrapped as unknown as { __help: () => string }).__help = () => renderApiHelp(name)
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
    ;(group as unknown as { __help: () => string }).__help = () => renderGroupHelp(groupKey)
  }
  cur[segs[segs.length - 1]] = wrapped
}
