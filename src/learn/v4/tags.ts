/**
 * 节点标签列表的归一化。
 *
 * 节点标签统一叫 `tags`，是一个字符串数组；落盘前后都按这里清洗：
 * 去空、trim、忽略大小写去重。旧数据里的单数 `tag` 由 normalizeNode 兼容读入。
 */

export function normalizeTags(value: unknown): string[] {
  const raw = Array.isArray(value) ? value : typeof value === 'string' ? [value] : []
  const out: string[] = []
  const seen = new Set<string>()
  for (const item of raw) {
    if (typeof item !== 'string') continue
    const tag = item.trim()
    if (!tag) continue
    const key = tag.toLocaleLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    out.push(tag)
  }
  return out
}
