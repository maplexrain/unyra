/**
 * HTML text escaping: one source of truth, used in two places.
 *
 * exportDoc (producing a portable .html) and document fences (HTML fragments assembled at parse time)
 * each carried a verbatim copy of the implementation and mapping table, so they are consolidated
 * here.
 *
 * Why the syntax/Theme copy is **not** merged in: it states it is intentionally duplicated — the
 * syntax layer should not depend back on those renderer modules. Only the copy shared by export and
 * fences lives here.
 *
 * The escape table covers just these five chars (& < > " '): sufficient for both places — text
 * nodes, and quoted attribute values.
 */
export const HTML_ESCAPE: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }

/** Text escaping: any literal inserted into the body should go through it first */
export function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => HTML_ESCAPE[c] as string)
}
