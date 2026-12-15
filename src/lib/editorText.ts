/**
 * Canonical form and line-ending style for editor text.
 *
 * CodeMirror's `Text` splits on `\n` only: `EditorState.create({ doc: 'a\r\nb' })` reads
 * back as `a\nb`; `\r\n` / `\r` are folded to `\n`. So 'the body in the editor' and
 * 'the baseline body on disk / in the store' can't be compared as raw strings: a Windows
 * CRLF file would be flagged 'modified' right after opening, lighting an unsaved dot on
 * the tab for no reason.
 *
 * Every comparison crossing this boundary goes through `normalizeEditorText` first; when
 * saving back to the original file, `withLineEnding` restores its original line-ending
 * style, so one save doesn't rewrite every line ending in the file.
 */

/** Normalize CRLF / CR to LF (the canonical form used inside CodeMirror) */
export function normalizeEditorText(text: string): string {
  return text.indexOf('\r') === -1 ? text : text.replace(/\r\n?/g, '\n')
}

/** Whether two bodies are equal under editor semantics (differing only in line ending doesn't count as a change) */
export function sameEditorText(a: string, b: string): boolean {
  return a === b || normalizeEditorText(a) === normalizeEditorText(b)
}

/** Line-ending style of a body: take the first line break; LF if there is none */
export function lineEndingOf(text: string): '\r\n' | '\r' | '\n' {
  const r = text.indexOf('\r')
  const n = text.indexOf('\n')
  if (r === -1) return '\n'
  if (n === -1) return '\r'
  if (r < n) return text[r + 1] === '\n' ? '\r\n' : '\r'
  return '\n'
}

/** Write a body (usually from the editor, LF) in the given line-ending style */
export function withLineEnding(text: string, ending: '\r\n' | '\r' | '\n'): string {
  const lf = normalizeEditorText(text)
  return ending === '\n' ? lf : lf.replace(/\n/g, ending)
}
