/**
 * Shared context for document fence rendering.
 *
 * These types previously rode along with the 'Markdown document plugin'; after plugin categories were
 * removed, built-in fences (plot / mermaid / videos / quote / aiqa / pisc / component) still needed
 * the same set of utilities, so they live separately here to keep the renderer from depending back
 * on the plugin host.
 */
import { escapeHtml } from './htmlEscape'

export { escapeHtml }

/**
 * Stuff a whole source snippet into a data-* attribute.
 *
 * encodeURIComponent rather than HTML escaping: the source contains everything (quotes, newlines,
 * backticks), and mixing it with HTML escape rules is the hardest to debug; after encoding the
 * attribute holds only safe chars, and hydrate decodes it back.
 */
export function encodeAttr(s: string): string {
  return encodeURIComponent(s)
}

/** Inverse of encodeAttr; returns an empty string when the attribute is absent */
export function decodeAttr(raw: string | null | undefined): string {
  if (!raw) return ''
  try {
    return decodeURIComponent(raw)
  } catch {
    // Hand-edited HTML may be half-encoded: returning it as-is beats throwing
    return raw
  }
}

/** Utilities handed to built-in fence renderers at parse time */
export interface FenceRenderContext {
  /** Text escaping */
  escape: typeof escapeHtml
  /** Source → string safe to put in an attribute */
  attr: typeof encodeAttr
}
