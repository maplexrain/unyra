/**
 * Strong validation of delivery ledger inputs: move "what the model should write" from the
 * prompt into the sandbox interception layer.
 *
 * Previously the prompt described the shape of files / sources in long prose; when the model
 * got it wrong, the UI received a silently dropped half-ledger (normalizeDelivery fails
 * leniently), while the model still believed it had delivered — the most typical "stated in
 * the prompt but nobody enforces it" rule. Now we validate at the call site and return
 * structured error codes; the model can fix it in one rexecute, and the ledger is written only
 * when valid.
 *
 * Validation rules (2026-12-02 execution book 2.2):
 * - files entry: must have a non-empty `path`, and `action` must be one of created / updated /
 *   deleted;
 * - sources entry: must have `title` and an http(s) `url`;
 * - **an empty array is valid**: pure local work has no sources, `sources: []` must pass —
 *   otherwise the model invents a URL just to "pass validation";
 * - unknown keys error out directly and list the allowed keys, so the model does not assume a
 *   written field takes effect.
 */
import { normalizeDelivery, type DeliveryRecord } from './delivery'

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
const FILE_KEYS = ['path', 'action', 'note', 'goalId', 'nodeId', 'title', 'deliveryPath', 'docPath'] as const
const SOURCE_KEYS = ['title', 'url'] as const
const ACTIONS = ['created', 'updated', 'deleted'] as const

const SHAPE_HINT =
  'Valid shape: { files: [{ path: "node/doc", action: "updated", note?: "what changed" }], sources: [{ title: "Title", url: "https://..." }] }; ' +
  'legal path forms: data-tree title path (goal/chapter/doc), file receipt uuid, @files/<file>, @workspace/<file> (singular, never @workspaces/...), or an existing external absolute path; ' +
  'pass sources: [] when there are no sources, files: [] when no files changed, and omit delivery when neither applies.'

function extraKeys(object: Record<string, unknown>, allowed: readonly string[]): string[] {
  return Object.keys(object).filter((key) => !allowed.includes(key))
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
        error: `delivery.files[${index}] has unsupported fields: ${badKeys.join(', ')}. Only path / action / note / goalId / nodeId are recognized (title / deliveryPath / docPath are legacy compatibility fields; use path for new records).`,
      }
    }
    const path = typeof file.path === 'string' ? file.path.trim() : ''
    if (!path) {
      return {
        ok: false,
        code: 'DELIVERY_SCHEMA_INVALID',
        error: `delivery.files[${index}] is missing path: use the user-facing path (data tree path or workspace-relative path), not nodeId.`,
      }
    }
    if (/^@workspaces(?:\/|$)/i.test(path)) {
      return {
        ok: false,
        code: 'DELIVERY_SCHEMA_INVALID',
        error: `delivery.files[${index}].path "${path}" is illegal: @workspaces (plural) is not a valid delivery path. Use @files/<file> for the goal file area or @workspace/<file> for the current node workspace (singular); verify with api.files.stat before re-delivery.`,
      }
    }
    const alias = path.match(/^@([^/]+)\//)
    if (alias && alias[1] !== 'files' && alias[1] !== 'workspace') {
      return {
        ok: false,
        code: 'DELIVERY_SCHEMA_INVALID',
        error: `delivery.files[${index}].path "${path}" uses unsupported alias @${alias[1]}/; only @files/<file> or @workspace/<file> are legal @-paths.`,
      }
    }
    // External absolute paths are legal for files outside the goal (form ④); reject file:// and path escapes here.
    if (/^file:\/\//i.test(path) || path.split(/[\\/]/).includes('..')) {
      return {
        ok: false,
        code: 'DELIVERY_SCHEMA_INVALID',
        error: `delivery.files[${index}].path "${path}" is not a valid delivery path: no file:// URL and no .. traversal. Use a data-tree title path, @files/<file>, @workspace/<file>, or a plain external absolute path.`,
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
