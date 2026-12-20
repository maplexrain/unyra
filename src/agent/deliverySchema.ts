/**
 * Strong validation of delivery ledger inputs: move "what the model should write" from the
 * prompt into the sandbox interception layer.
 *
 * Validation rules:
 * - files entry: non-empty real `path` (absolute path, `@files/…`, `@goal/…`, or `@docs/<nodeId>`
 *   for a teaching document), `action` one of created / updated / deleted;
 * - the delivery layer does not classify targets: the real path alone identifies the artifact,
 *   and the content browser chooses the viewer when it is clicked;
 * - sources entry: `title` and an http(s) `url`;
 * - **an empty array is valid**: pure local work has no sources, `sources: []` must pass;
 * - unknown keys error out directly and list the allowed keys.
 */
import { normalizeDelivery, type DeliveryRecord } from './delivery'
import { isAbsolutePath, parseAlias } from '../learn/pathAliases'

export type DeliveryIssueCode = 'DELIVERY_SCHEMA_INVALID'

export interface DeliveryValidationOk {
  ok: true
  /** The normalized ledger; undefined when arrays are empty (the UI does not render the delivery block) */
  value: DeliveryRecord | undefined
}

export interface DeliveryValidationFail {
  ok: false
  code: DeliveryIssueCode
  /** Correction guidance shown to the model: say it all once, do not make it try a third time */
  error: string
}

export type DeliveryValidation = DeliveryValidationOk | DeliveryValidationFail

const DELIVERY_KEYS = ['files', 'sources'] as const
const FILE_KEYS = ['path', 'action', 'title', 'note', 'goalId'] as const
const SOURCE_KEYS = ['title', 'url'] as const
const ACTIONS = ['created', 'updated', 'deleted'] as const

const SHAPE_HINT =
  'Valid shape: { files: [{ path: "@docs/<nodeId>" | "@files/<file>" | "@goal/<file>" | "C:/abs/path", title?: "Display title", action: "updated", note?: "what changed" }], sources: [{ title: "Title", url: "https://..." }] }; ' +
  'path is a real path only — teaching documents use @docs/<nodeId>, goal files use their actual receipt path (@files/... or absolute); ' +
  'the content browser decides how to open the target from its path. title is display-only (never used to resolve the target); do not send nodeId/deliveryPath. ' +
  'pass sources: [] when there are no sources, files: [] when no files changed, and omit delivery when neither applies.'

function extraKeys(object: Record<string, unknown>, allowed: readonly string[]): string[] {
  return Object.keys(object).filter((key) => !allowed.includes(key))
}

/** Delivery paths are real paths only: absolute, or an alias resolving to a real file/node record. */
function pathProblem(path: string): string | null {
  if (/^file:\/\//i.test(path)) return 'file:// URLs are not accepted'
  if (path.split(/[\\/]/).some((seg) => seg === '..')) return '.. traversal is not accepted'
  if (isAbsolutePath(path)) return null
  if (!path.startsWith('@')) {
    return 'must be an absolute path or a path alias (@docs/<nodeId>, @files/<file>, @goal/<file>); title paths and bare uuids are not paths'
  }
  if (/^@workspaces?(?:\/|$)/i.test(path)) return 'workspace aliases are retired; use @files/<file> or @docs/<nodeId>'
  const alias = parseAlias(path)
  if (!alias || !alias.rest) {
    return 'alias must be one of @docs/<nodeId>, @files/<file>, @goal/<file> and include a target'
  }
  return null
}

/**
 * Validate one delivery submission. When ok, `value` is already normalized (deduped, truncated,
 * invalid URLs filtered out).
 */
export function validateDeliverySubmission(raw: unknown): DeliveryValidation {
  if (raw === undefined || raw === null) return { ok: true, value: undefined }
  if (typeof raw !== 'object' || Array.isArray(raw)) {
    return { ok: false, code: 'DELIVERY_SCHEMA_INVALID', error: 'delivery must be an object, not a string or array.' + SHAPE_HINT }
  }
  const record = raw as Record<string, unknown>
  const unknown = extraKeys(record, DELIVERY_KEYS)
  if (unknown.length) {
    return {
      ok: false,
      code: 'DELIVERY_SCHEMA_INVALID',
      error: 'delivery has unsupported fields: ' + unknown.join(', ') + '. Only files and sources are recognized.' + SHAPE_HINT,
    }
  }
  if (record.files !== undefined && !Array.isArray(record.files)) {
    return { ok: false, code: 'DELIVERY_SCHEMA_INVALID', error: 'delivery.files must be an array (pass [] when empty).' + SHAPE_HINT }
  }
  if (record.sources !== undefined && !Array.isArray(record.sources)) {
    return { ok: false, code: 'DELIVERY_SCHEMA_INVALID', error: 'delivery.sources must be an array (pass [] when empty).' + SHAPE_HINT }
  }

  for (const [index, item] of ((record.files as unknown[]) ?? []).entries()) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      return { ok: false, code: 'DELIVERY_SCHEMA_INVALID', error: `delivery.files[${index}] must be an object.` + SHAPE_HINT }
    }
    const file = item as Record<string, unknown>
    const badKeys = extraKeys(file, FILE_KEYS)
    if (badKeys.length) {
      return {
        ok: false,
        code: 'DELIVERY_SCHEMA_INVALID',
        error: `delivery.files[${index}] has unsupported fields: ${badKeys.join(', ')}. Only path / title / action / note / goalId are recognized; the target is identified by path alone (title is display-only).`,
      }
    }
    const path = typeof file.path === 'string' ? file.path.trim() : ''
    if (!path) {
      return {
        ok: false,
        code: 'DELIVERY_SCHEMA_INVALID',
        error: `delivery.files[${index}] is missing path: put a real path (e.g. @docs/<nodeId>, @files/<file>, or an absolute path).`,
      }
    }
    const bad = pathProblem(path)
    if (bad) {
      return {
        ok: false,
        code: 'DELIVERY_SCHEMA_INVALID',
        error: `delivery.files[${index}].path "${path}" is not a valid delivery path: ${bad}.`,
      }
    }
    if (!ACTIONS.includes(file.action as (typeof ACTIONS)[number])) {
      return {
        ok: false,
        code: 'DELIVERY_SCHEMA_INVALID',
        error: `delivery.files[${index}].action must be one of ${ACTIONS.join(' / ')} (got: ${String(file.action ?? '(missing)')}).`,
      }
    }
  }

  for (const [index, item] of ((record.sources as unknown[]) ?? []).entries()) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      return { ok: false, code: 'DELIVERY_SCHEMA_INVALID', error: `delivery.sources[${index}] must be an object.` + SHAPE_HINT }
    }
    const source = item as Record<string, unknown>
    const badKeys = extraKeys(source, SOURCE_KEYS)
    if (badKeys.length) {
      return {
        ok: false,
        code: 'DELIVERY_SCHEMA_INVALID',
        error: `delivery.sources[${index}] has unsupported fields: ${badKeys.join(', ')}. Only title and url are recognized.`,
      }
    }
    const title = typeof source.title === 'string' ? source.title.trim() : ''
    const url = typeof source.url === 'string' ? source.url.trim() : ''
    if (!title) {
      return { ok: false, code: 'DELIVERY_SCHEMA_INVALID', error: `delivery.sources[${index}] is missing title: provide the source title.` }
    }
    if (!/^https?:\/\//i.test(url)) {
      return {
        ok: false,
        code: 'DELIVERY_SCHEMA_INVALID',
        error: `delivery.sources[${index}].url must be an http(s) link (got: ${url || '(missing)'}). Only record pages actually read this round; do not fabricate.`,
      }
    }
  }

  // Normalization happens here in one place: validation already passed, so only length / dedupe issues remain
  return { ok: true, value: normalizeDelivery(record) }
}