/**
 * V4 类型实现共用的小工具。
 *
 * 这里刻意只放**纯函数**：不 import 任何 store / graph / UI 模块，也不带模块级可变状态。
 * `slugKey` 与 V3 的 `graph/nodes.normalizeKey` 口径一致（去首尾空白、转小写、抹掉空白），
 * 复制一份而不是 import，是为了让 `src/learn/v4/` 不反向依赖 V3 的 graph 聚合层。
 */

/** 只剩一个字符串时才认；其余一律给默认值 */
export function text(value: unknown, fallback = ''): string {
  return typeof value === 'string' ? value : fallback
}

/** 去首尾空白后的字符串 */
export function trimmed(value: unknown): string {
  return text(value).trim()
}

/** 安全取数组；非数组一律空 */
export function list<T>(value: unknown): T[] {
  return Array.isArray(value) ? (value as T[]) : []
}

/** 真值判断一个对象（非 null、非数组） */
export function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value)
}

/** 与 V3 normalizeKey 同口径的去重键 */
export function slugKey(title: string): string {
  return title.trim().toLowerCase().replace(/[\s\u3000]+/g, '')
}

/** 把任意输入折成有限数（非法 / NaN 退回 fallback） */
export function num(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback
}

/** 卡片副标题拼接：片段用 · 连起来，空片段自动丢掉 */
export function joinBits(bits: Array<string | undefined | false>): string {
  return bits.filter((b): b is string => !!b).join(' · ')
}

/** 文本摘要：压平换行并截断，用于卡片 excerpt */
export function excerpt(body: string, max = 80): string {
  const flat = body.replace(/\s+/g, ' ').trim()
  return flat.length > max ? flat.slice(0, max) + '…' : flat
}
