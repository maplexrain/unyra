/**
 * Message title: name one card in a run of consecutive turns; this is not a body summary.
 *
 * Hard limit of 10 characters: the model tends to write a full sentence, but the card header
 * in the UI can only hold a short snippet. Truncate by Unicode code point here (Array.from),
 * so Chinese and emoji each count as one character; newlines and repeated spaces are first
 * collapsed to a single space so the header does not wrap to two lines. An empty title
 * returns '' and the caller omits the field outright.
 */
export const MESSAGE_TITLE_MAX = 10

export function normalizeMessageTitle(value: unknown): string {
  if (typeof value !== 'string') return ''
  const oneLine = value.replace(/\s+/g, ' ').trim()
  return Array.from(oneLine).slice(0, MESSAGE_TITLE_MAX).join('')
}
