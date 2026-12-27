/**
 * Shared building blocks for the component renderers.
 *
 * The renderers themselves only decide *what* a component is made of; how a piece of text is
 * formatted, which colour a tone maps to and how a slot list is picked all live here, so the nine
 * layout recipes, the generic card and the newer components cannot drift apart.
 *
 * Styling is **not** here: the markup carries `mc-*` classes and `data-tone`, and
 * `styles/doc-components.css` owns every visual decision.
 */

import type { ComponentNode, ComponentRenderCtx, ComponentSlotNode } from './types'

/** The accent colours a component may use; `data-tone` in the stylesheet resolves them to theme tokens. */
export type Tone = 'seal' | 'ok' | 'warn' | 'info' | 'violet' | 'ink'

/**
 * Map whatever the author wrote (`type` / `tone` attribute) onto a supported tone.
 * Unknown values fall back to `seal`, the document's own accent.
 */
export function toneOf(raw?: string): Tone {
  switch ((raw || '').trim().toLowerCase()) {
    case 'ok':
    case 'success':
    case 'green':
      return 'ok'
    case 'warn':
    case 'warning':
    case 'amber':
      return 'warn'
    case 'sky':
    case 'info':
    case 'blue':
      return 'info'
    case 'purple':
    case 'violet':
      return 'violet'
    case 'ink':
    case 'muted':
    case 'neutral':
      return 'ink'
    default:
      return 'seal'
  }
}

/** ` data-tone="…"` for a root or an item; tones come from a fixed list, so no escaping is needed. */
export function toneAttr(tone: Tone): string {
  return ` data-tone="${tone}"`
}

/** First non-empty slot text among the given names (aliases included). */
export function getSlotText(node: ComponentNode, ...slotNames: string[]): string {
  for (const name of slotNames) {
    const list = node.slots[name]
    if (list && list.length > 0 && list[0]!.content) {
      return list[0]!.content
    }
  }
  return ''
}

/**
 * The item list of a repeated-slot component: the first slot name that exists, otherwise every
 * child node in written order (the fallback that keeps `<Steps><div>…</div></Steps>` working).
 */
export function slotItems(node: ComponentNode, ...slotNames: string[]): ComponentSlotNode[] {
  for (const name of slotNames) {
    const list = node.slots[name]
    if (list && list.length > 0) return list
  }
  return node.children
}

/** The component body allows a small amount of structured HTML: lists collapse to compact '•' lines, paragraphs/divs to line breaks */
export function normalizeRichText(text: string): string {
  if (!text.includes('<')) return text
  return text
    .replace(/<\/?(?:ul|ol)\b[^>]*>/gi, '')
    .replace(/<li\b[^>]*>/gi, '\n• ')
    .replace(/<\/li>/gi, '')
    .replace(/<\/?(?:p|div|section|article)\b[^>]*>/gi, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

/** Text helper: only fields explicitly declared by the component definition go through Markdown; the rest are escaped as plain text */
export function fmt(text: string, ctx: ComponentRenderCtx, field?: string): string {
  if (!text) return ''
  const normalized = normalizeRichText(text)
  if (!normalized) return ''
  if (!field || !ctx.markdown?.has(field) || !ctx.renderInline) return ctx.escape(normalized)
  // Card body is inline-level: render line by line then join with <br>, so multi-line content isn't wrapped by markdown into <p>/<ul>.
  return normalized
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => {
      try {
        return ctx.renderInline!(line)
      } catch {
        return ctx.escape(line)
      }
    })
    .join('<br>')
}

/** Formula field: hand to math rendering when declared math explicitly; otherwise treat as plain text */
export function fmtMath(text: string, ctx: ComponentRenderCtx, field: string): string {
  if (!text) return ''
  if (!ctx.math?.has(field) || !ctx.renderInline) return fmt(text, ctx)
  const tex = normalizeRichText(text).trim()
  if (!tex) return ''
  const wrapped = /[$]|\\\(|\\\[/.test(tex) ? tex : `$${tex}$`
  try {
    return ctx.renderInline(wrapped)
  } catch {
    return ctx.escape(tex)
  }
}
