/**
 * 交付账的**入参强校验**：把「模型应该怎么写」从提示词搬到沙箱拦截层。
 *
 * 从前提示词用大段文字描述 files / sources 的形状，模型写错时界面拿到的是被静默丢弃的
 * 半截账（normalizeDelivery 宽容失败），模型还以为自己交付成功——这是最典型的
 * 「提示词里写了、但没人执行」的规则。现在在调用口当场校验并回结构化错误码，
 * 模型 rexecute 一次就能改对；写对了才落账。
 *
 * 校验口径（2026-12-02 执行书 2.2）：
 * - files 项：必须有非空 `path`，`action` 必须是 created / updated / deleted 三者之一；
 * - sources 项：必须有 `title` 与 http(s) `url`；
 * - **空数组是合法的**：纯本地创作没有来源，`sources: []` 必须通过，否则模型会为了
 *   「过校验」编一个 URL；
 * - 不认识的键直接报错并列出允许的键，避免模型以为写了字段就会生效。
 */
import { normalizeDelivery, type DeliveryRecord } from './delivery'

export type DeliveryIssueCode = 'DELIVERY_SCHEMA_INVALID'

export interface DeliveryValidationOk {
  ok: true
  /** 归一化后的账；空数组时为 undefined（界面不渲染交付块） */
  value: DeliveryRecord | undefined
}

export interface DeliveryValidationFail {
  ok: false
  code: DeliveryIssueCode
  /** 给模型看的修正指引：一次说清，别让它试第三遍 */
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
 * 校验一次 delivery 提交。返回 ok 时 `value` 已归一化（去重、截断、过滤非法 URL）。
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

  // 归一化在这里统一做：校验已过，只可能是长度/去重问题
  return { ok: true, value: normalizeDelivery(record) }
}
