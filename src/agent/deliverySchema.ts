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
  '合法形态：{ files: [{ path: "节点/文档", action: "updated", note?: "改了什么" }], sources: [{ title: "标题", url: "https://..." }] }；' +
  '没有来源就传 sources: []，没有改动文件就传 files: []，两样都没有就不传 delivery。'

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
    return { ok: false, code: 'DELIVERY_SCHEMA_INVALID', error: 'delivery 必须是对象，不是字符串或数组。' + SHAPE_HINT }
  }
  const record = raw as Record<string, unknown>
  const unknown = extraKeys(record, DELIVERY_KEYS)
  if (unknown.length) {
    return {
      ok: false,
      code: 'DELIVERY_SCHEMA_INVALID',
      error: 'delivery 里有不生效的字段：' + unknown.join('、') + '。只认 files 与 sources。' + SHAPE_HINT,
    }
  }
  if (record.files !== undefined && !Array.isArray(record.files)) {
    return { ok: false, code: 'DELIVERY_SCHEMA_INVALID', error: 'delivery.files 必须是数组（没有就传 []）。' + SHAPE_HINT }
  }
  if (record.sources !== undefined && !Array.isArray(record.sources)) {
    return { ok: false, code: 'DELIVERY_SCHEMA_INVALID', error: 'delivery.sources 必须是数组（没有就传 []）。' + SHAPE_HINT }
  }

  for (const [index, item] of ((record.files as unknown[]) ?? []).entries()) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      return { ok: false, code: 'DELIVERY_SCHEMA_INVALID', error: `delivery.files[${index}] 必须是对象。` + SHAPE_HINT }
    }
    const file = item as Record<string, unknown>
    const badKeys = extraKeys(file, FILE_KEYS)
    if (badKeys.length) {
      return {
        ok: false,
        code: 'DELIVERY_SCHEMA_INVALID',
        error: `delivery.files[${index}] 有无效字段：${badKeys.join('、')}。本项只认 path / action / note / goalId / nodeId（title / deliveryPath / docPath 是旧数据兼容字段，新账请统一用 path）。`,
      }
    }
    const path = typeof file.path === 'string' ? file.path.trim() : ''
    if (!path) {
      return {
        ok: false,
        code: 'DELIVERY_SCHEMA_INVALID',
        error: `delivery.files[${index}] 缺 path：写面向用户的路径（数据树路径或工作区相对路径），不要用 nodeId 顶替。`,
      }
    }
    if (!ACTIONS.includes(file.action as (typeof ACTIONS)[number])) {
      return {
        ok: false,
        code: 'DELIVERY_SCHEMA_INVALID',
        error: `delivery.files[${index}].action 必须是 ${ACTIONS.join(' / ')} 之一（实际：${String(file.action ?? '缺省')}）。`,
      }
    }
  }

  for (const [index, item] of ((record.sources as unknown[]) ?? []).entries()) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      return { ok: false, code: 'DELIVERY_SCHEMA_INVALID', error: `delivery.sources[${index}] 必须是对象。` + SHAPE_HINT }
    }
    const source = item as Record<string, unknown>
    const badKeys = extraKeys(source, SOURCE_KEYS)
    if (badKeys.length) {
      return {
        ok: false,
        code: 'DELIVERY_SCHEMA_INVALID',
        error: `delivery.sources[${index}] 有无效字段：${badKeys.join('、')}。本项只认 title 与 url。`,
      }
    }
    const title = typeof source.title === 'string' ? source.title.trim() : ''
    const url = typeof source.url === 'string' ? source.url.trim() : ''
    if (!title) {
      return { ok: false, code: 'DELIVERY_SCHEMA_INVALID', error: `delivery.sources[${index}] 缺 title：写这条来源的标题。` }
    }
    if (!/^https?:\/\//i.test(url)) {
      return {
        ok: false,
        code: 'DELIVERY_SCHEMA_INVALID',
        error: `delivery.sources[${index}].url 必须是 http(s) 链接（实际：${url || '缺省'}）。只登记本轮真正读过的网页，不要编造。`,
      }
    }
  }

  // Normalization happens here in one place: validation already passed, so only length / dedupe issues remain
  return { ok: true, value: normalizeDelivery(record) }
}
