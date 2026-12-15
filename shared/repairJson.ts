/**
 * Conservative rescue of broken JSON: only 'the first complete JSON value + trailing garbage'.
 *
 * Concurrent writes once left a plugin KV as `{...}]}0afc-...}]}`: a complete object up front with a
 * tail of bytes left over from the previous write glued on. A whole-file JSON.parse fails, but the
 * leading object is intact — rescue it so the plugin can at least keep reading, and the next write
 * restores a valid file.
 *
 * Only returns when the top level is an object; if the syntax is broken inside the object, or it is
 * not JSON at all, it returns null. No guessing, no half records.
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

/** Find the end offset of the first balanced top-level value (skipping brackets and escapes inside strings) */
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
