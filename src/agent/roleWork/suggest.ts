/**
 * `chat.send.suggest` 的统一清洗：建议是**用户下一步可以说什么**，不是 agent 的回复。
 *
 * 形状钉在这里，三处共用：沙箱入口、通道落盘、读盘归一化。规则：
 * - 最多 4 条，每条压成单行、去掉多余空白；
 * - 超过 60 字截断（点击后会直接发出去，太长不像一句用户会说的话）；
 * - 去重，空串丢弃；没有有效项时返回 undefined（不写这个字段）。
 */

export const SUGGEST_MAX_ITEMS = 4
export const SUGGEST_MAX_CHARS = 60

export function normalizeSuggest(raw: unknown): string[] | undefined {
  const list = typeof raw === 'string' ? [raw] : Array.isArray(raw) ? raw : []
  const out: string[] = []
  for (const item of list) {
    if (typeof item !== 'string') continue
    const oneLine = item.replace(/\s+/g, ' ').trim()
    if (!oneLine) continue
    const text =
      oneLine.length > SUGGEST_MAX_CHARS
        ? oneLine.slice(0, SUGGEST_MAX_CHARS - 1).trimEnd() + '…'
        : oneLine
    if (out.includes(text)) continue
    out.push(text)
    if (out.length >= SUGGEST_MAX_ITEMS) break
  }
  return out.length ? out : undefined
}
