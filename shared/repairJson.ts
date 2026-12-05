/**
 * 坏 JSON 的保守抢救：只认「第一个完整 JSON 值 + 后面的垃圾」。
 *
 * 插件 KV 曾经被并发写弄出过 `{...}]}0afc-...}]}`：前面是一份完整对象，
 * 末尾多了一截上一次写剩下/拼上的字节。整份 JSON.parse 会失败，但前面的对象
 * 是完好的——把它救回来，至少让插件能继续读、下一次写会把文件恢复成合法 JSON。
 *
 * 只在「顶层是对象」时返回；语法坏在对象内部、或根本不是 JSON 时返回 null，
 * 不猜、不截半条数据。
 */
export function salvageJsonObject(text: string): Record<string, unknown> | null {
  const end = firstCompleteValueEnd(text)
  if (end <= 0) return null
  try {
    const raw = JSON.parse(text.slice(0, end)) as unknown
    return raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Record<string, unknown>) : null
  } catch {
    return null
  }
}

/** 扫到第一个括号配平的顶层值结束位置（跳过字符串里的括号与转义） */
function firstCompleteValueEnd(text: string): number {
  let depth = 0
  let inString = false
  let escaped = false
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]
    if (inString) {
      if (escaped) escaped = false
      else if (ch === '\\') escaped = true
      else if (ch === '"') inString = false
      continue
    }
    if (ch === '"') {
      inString = true
      continue
    }
    if (ch === '{' || ch === '[') depth++
    else if (ch === '}' || ch === ']') {
      depth--
      if (depth === 0) return i + 1
      if (depth < 0) return -1
    }
  }
  return -1
}
