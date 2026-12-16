/**
 * Normalization of the node tag list.
 *
 * Node tags are uniformly called `tags`, a string array; cleaned here both before
 * persisting and after loading: drop empties, trim, de-duplicate case-insensitively. The
 * legacy singular `tag` in old data is read compatibly by normalizeNode.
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
