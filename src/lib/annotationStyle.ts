import type { AnnotationStyle } from '../learn/types'
import { highlightCssFor, normalizeHighlightColor } from '../../shared/annotationHighlights'

/**
 * Style palette and inline-style generation for annotation text.
 *
 * Only the key (e.g. 'seal') is stored in the data; at render time it maps to a theme CSS
 * variable: dark mode follows automatically, and no arbitrary CSS is injected into the data.
 * Foreground and background share the same key set.
 */

export interface AnnoColor {
  key: string
  label: string
  /** Foreground color */
  fg: string
  /** Background color: low-opacity fill, so it does not cover the body text */
  bg: string
}

export const ANNO_COLORS: AnnoColor[] = [
  {
    key: 'seal',
    label: 'Seal red',
    fg: 'var(--color-seal-deep)',
    bg: 'rgba(249, 115, 22, 0.38)',
  },
  {
    key: 'ink',
    label: 'Ink',
    fg: 'var(--color-ink-strong)',
    bg: 'rgba(120, 113, 108, 0.3)',
  },
  {
    key: 'ok',
    label: 'Moss green',
    fg: 'var(--color-ok-text)',
    bg: 'rgba(163, 230, 53, 0.45)',
  },
  {
    key: 'warn',
    label: 'Ochre',
    fg: 'var(--color-warn-deep)',
    bg: 'rgba(234, 179, 8, 0.42)',
  },
  {
    key: 'blue',
    label: 'Indigo blue',
    fg: 'var(--color-anno-blue)',
    bg: 'rgba(56, 189, 248, 0.4)',
  },
  {
    key: 'purple',
    label: 'Purple',
    fg: 'var(--color-anno-purple)',
    bg: 'rgba(168, 85, 247, 0.35)',
  },
]

export const ANNO_COLOR_KEYS = new Set(ANNO_COLORS.map((c) => c.key))

const FG = new Map(ANNO_COLORS.map((c) => [c.key, c.fg]))
const BG = new Map(ANNO_COLORS.map((c) => [c.key, c.bg]))

/** Validate/clean: keep only color keys in the palette and known boolean toggles */
export function normalizeAnnotationStyle(raw: unknown): AnnotationStyle | undefined {
  if (!raw || typeof raw !== 'object') return undefined
  const r = raw as Record<string, unknown>
  const out: AnnotationStyle = {}
  const fg = typeof r.fg === 'string' && ANNO_COLOR_KEYS.has(r.fg) ? r.fg : undefined
  const bg = typeof r.bg === 'string' && ANNO_COLOR_KEYS.has(r.bg) ? r.bg : undefined
  const highlight = normalizeHighlightColor(r.highlight)
  if (fg) out.fg = fg
  if (bg) out.bg = bg
  if (highlight) out.highlight = highlight
  if (r.underline === true) out.underline = true
  if (r.strike === true) out.strike = true
  if (r.bold === true) out.bold = true
  if (r.italic === true) out.italic = true
  return Object.keys(out).length ? out : undefined
}

/** Style object → CSS property table; used both at render time (DOM) and in the editing window's live preview (React) */
export function annotationCss(style?: AnnotationStyle): Record<string, string> {
  const out: Record<string, string> = {}
  if (!style) return out
  const fg = style.fg ? FG.get(style.fg) : undefined
  if (fg) out.color = fg
  const bg = style.bg ? BG.get(style.bg) : undefined
  if (bg) {
    out.backgroundImage = `linear-gradient(180deg, transparent 42%, ${bg} 42%, ${bg} 82%, transparent 82%)`
    out.backgroundColor = 'transparent'
  }
  // Explicit mark color wins over the legacy highlighter-line background; theme keeps CSS defaults.
  Object.assign(out, highlightCssFor(style))
  const deco: string[] = []
  if (style.underline) deco.push('underline')
  if (style.strike) deco.push('line-through')
  if (deco.length) out.textDecorationLine = deco.join(' ')
  if (style.bold) out.fontWeight = '700'
  if (style.italic) out.fontStyle = 'italic'
  return out
}

/** Write styles straight onto the element (applied to the generated DOM at render time) */
export function applyAnnotationStyle(el: HTMLElement, style?: AnnotationStyle): void {
  const css = annotationCss(style)
  for (const [k, v] of Object.entries(css)) el.style.setProperty(kebab(k), v)
}

function kebab(prop: string): string {
  return prop.replace(/[A-Z]/g, (m) => `-${m.toLowerCase()}`)
}

/**
 * Stable serialization, used by the renderer to compare whether content changed and to pass it
 * across effects. Field order is fixed and booleans use 0/1, so the same style is not falsely
 * flagged as changed just because object key order differs.
 */
export function serializeStyle(style?: AnnotationStyle): string {
  if (!style) return ''
  const bit = (v?: boolean) => (v ? '1' : '0')
  return [
    style.fg ?? '',
    style.bg ?? '',
    bit(style.underline),
    bit(style.strike),
    bit(style.bold),
    bit(style.italic),
    style.highlight ?? '',
  ].join('|')
}

/** Background-only CSS for a mark (used by PDF rects, which have no text-style attributes). */
export function annotationHighlightCss(style?: AnnotationStyle): Record<string, string> {
  return highlightCssFor(style)
}

/** Inverse of serializeStyle */
export function parseStyle(s: string): AnnotationStyle | undefined {
  if (!s) return undefined
  const [fg, bg, underline, strike, bold, italic, highlight] = s.split('|')
  const out: AnnotationStyle = {}
  if (fg) out.fg = fg
  if (bg) out.bg = bg
  const hl = normalizeHighlightColor(highlight)
  if (hl) out.highlight = hl
  if (underline === '1') out.underline = true
  if (strike === '1') out.strike = true
  if (bold === '1') out.bold = true
  if (italic === '1') out.italic = true
  return Object.keys(out).length ? out : undefined
}
