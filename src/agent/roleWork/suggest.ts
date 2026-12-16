/**
 * Normalization for `chat.send.suggest`: a suggestion is **what the user might say next**, not
 * an agent reply.
 *
 * The shape is fixed here and shared by three places: the sandbox entry, channel persistence,
 * and read-back normalization. Rules:
 * - at most 4 items, each flattened to one line with extra whitespace stripped;
 * - truncate over 60 characters (on click it is sent as-is; too long does not read like a line
 *   a user would say);
 * - dedupe, drop empty strings; when there are no valid items return undefined (do not write
 *   the field).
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
