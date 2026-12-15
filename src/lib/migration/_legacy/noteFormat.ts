// @ts-nocheck
/** Private note-format normalization for the migration layer. */
export type NoteFormat = 'markdown' | 'text' | 'html' | 'typst'
export function normalizeNoteFormat(v: unknown): NoteFormat {
  if (typeof v === 'string') {
    const lower = v.toLowerCase().trim()
    if (lower === 'text' || lower === 'plain' || lower === 'txt') return 'text'
    if (lower === 'html' || lower === 'htm') return 'html'
    if (lower === 'typst' || lower === 'typ') return 'typst'
  }
  return 'markdown'
}
