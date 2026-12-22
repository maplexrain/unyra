/**
 * Normalization for `chat.send.tags`: short visible pills on a message bubble.
 *
 * Rules are fixed here and shared by the sandbox entry, channel persistence and read-back
 * normalization:
 * - accept an array (preferred) or a single string split on commas / Chinese commas / newlines;
 * - flatten each tag to one line, strip a leading `#` (the UI renders the hash itself);
 * - truncate to 16 characters by code point, dedupe case-insensitively;
 * - at most 5 tags; no valid tags returns undefined so the field is omitted from storage.
 */
export const MESSAGE_TAG_MAX_ITEMS = 5
export const MESSAGE_TAG_MAX_CHARS = 16

function rawTagsOf(raw: unknown): unknown[] {
  if (typeof raw === 'string') return raw.split(/[,，\n]+/)
  return Array.isArray(raw) ? raw : []
}

export function normalizeMessageTags(raw: unknown): string[] | undefined {
  const out: string[] = []
  const seen = new Set<string>()
  for (const item of rawTagsOf(raw)) {
    if (typeof item !== 'string') continue
    const oneLine = item.replace(/^[\s#]+/, '').replace(/\s+/g, ' ').trim()
    if (!oneLine) continue
    const chars = Array.from(oneLine)
    const text = chars.slice(0, MESSAGE_TAG_MAX_CHARS).join('').trim()
    if (!text) continue
    const key = text.toLocaleLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    out.push(text)
    if (out.length >= MESSAGE_TAG_MAX_ITEMS) break
  }
  return out.length ? out : undefined
}