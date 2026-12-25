/**
 * Note source type definitions and default preference management:
 * - markdown: Markdown syntax (rich text, formulas, charts)
 * - text: plain text (no markup parsed)
 * - html: HTML (web markup, rich interaction)
 * - typst: Typst (modern scientific typesetting and math formulas)
 */

export type NoteFormat = 'markdown' | 'text' | 'html' | 'typst'

export const NOTE_FORMATS: readonly NoteFormat[] = ['markdown', 'text', 'html', 'typst'] as const

export const NOTE_FORMAT_META: Record<
  NoteFormat,
  { label: string; badge: string; desc: string; ext: string }
> = {
  markdown: {
    label: 'Markdown',
    badge: 'MD',
    desc: 'Rich-text markup, LaTeX formulas and charts',
    ext: '.md',
  },
  text: {
    label: 'Plain text',
    badge: 'TXT',
    desc: 'Plain text without formatting; original spaces and line breaks are preserved',
    ext: '.txt',
  },
  html: {
    label: 'HTML',
    badge: 'HTML',
    desc: 'Web markup language; interactive components',
    ext: '.html',
  },
  typst: {
    label: 'Typst',
    badge: 'TYP',
    desc: 'Modern scientific typesetting with high-precision academic formulas',
    ext: '.typ',
  },
}

const STORAGE_KEY = 'moji:default-note-format'

/** Read the user's preferred default format for new notes; markdown by default */
export function getDefaultNoteFormat(): NoteFormat {
  try {
    if (typeof localStorage !== 'undefined') {
      const v = localStorage.getItem(STORAGE_KEY)
      if (v === 'text' || v === 'html' || v === 'typst' || v === 'markdown') return v
    }
  } catch {}
  return 'markdown'
}

/** Save the user's preferred default format for new notes */
export function setDefaultNoteFormat(fmt: NoteFormat): void {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(STORAGE_KEY, fmt)
    }
  } catch {}
}

/** Tolerant normalization of the note format */
export function normalizeNoteFormat(v: unknown): NoteFormat {
  if (typeof v === 'string') {
    const lower = v.toLowerCase().trim()
    if (lower === 'text' || lower === 'plain' || lower === 'txt') return 'text'
    if (lower === 'html' || lower === 'htm') return 'html'
    if (lower === 'typst' || lower === 'typ') return 'typst'
    if (lower === 'markdown' || lower === 'md') return 'markdown'
  }
  return 'markdown'
}
