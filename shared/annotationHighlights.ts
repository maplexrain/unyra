/**
 * Selection-mark highlight palette shared by host UI, document/PDF persistence and
 * injected web/superdoc paint scripts.
 *
 * `theme` means "follow the app theme": it is stored as an absent highlight key so the
 * existing themed `--annot-mark` CSS rules apply. Other keys persist their swatch color as
 * the mark's background tint.
 */
export type HighlightColorKey =
  | 'theme'
  | 'amber'
  | 'rose'
  | 'sky'
  | 'mint'
  | 'violet'
  | 'orange'
  | 'coral'
  | 'lime'
  | 'teal'
  | 'cobalt'
  | 'indigo'
  | 'fuchsia'
  | 'slate'

export interface HighlightColorDef {
  key: HighlightColorKey
  /** Chinese source string passed through t() on the UI side */
  label: string
  rgb?: readonly [number, number, number]
  /** Background tint alpha used on marked text */
  alpha?: number
}

export const HIGHLIGHT_COLORS: readonly HighlightColorDef[] = [
  { key: 'theme', label: 'Follow app theme' },
  { key: 'amber', label: 'Warm amber', rgb: [246, 201, 69], alpha: 0.38 },
  { key: 'rose', label: 'Rose', rgb: [244, 114, 182], alpha: 0.28 },
  { key: 'sky', label: 'Sky', rgb: [96, 165, 250], alpha: 0.28 },
  { key: 'mint', label: 'Mint', rgb: [74, 222, 128], alpha: 0.28 },
  { key: 'violet', label: 'Light violet', rgb: [167, 139, 250], alpha: 0.28 },
  { key: 'orange', label: 'Apricot', rgb: [251, 146, 60], alpha: 0.3 },
  { key: 'coral', label: 'Coral', rgb: [248, 113, 113], alpha: 0.28 },
  { key: 'lime', label: 'Lime', rgb: [163, 230, 53], alpha: 0.28 },
  { key: 'teal', label: 'Teal', rgb: [45, 212, 191], alpha: 0.24 },
  { key: 'cobalt', label: 'Cobalt', rgb: [59, 130, 246], alpha: 0.24 },
  { key: 'indigo', label: 'Indigo violet', rgb: [129, 140, 248], alpha: 0.24 },
  { key: 'fuchsia', label: 'Fuchsia', rgb: [217, 70, 239], alpha: 0.2 },
  { key: 'slate', label: 'Slate', rgb: [120, 113, 108], alpha: 0.28 },
]

const EXPLICIT_KEYS: ReadonlySet<string> = new Set(
  HIGHLIGHT_COLORS.filter((c) => c.key !== 'theme').map((c) => c.key),
)

/** Explicit color key only; 'theme' / invalid / absent all collapse to undefined. */
export function normalizeHighlightColor(value: unknown): HighlightColorKey | undefined {
  return typeof value === 'string' && EXPLICIT_KEYS.has(value) ? (value as HighlightColorKey) : undefined
}

/** Canonical palette value for UI state (`theme` is the default). */
export function highlightColorValue(value: unknown): HighlightColorKey {
  return normalizeHighlightColor(value) ?? 'theme'
}

export function highlightColorDef(key: HighlightColorKey): HighlightColorDef {
  return HIGHLIGHT_COLORS.find((c) => c.key === key) ?? HIGHLIGHT_COLORS[0]!
}

/** Background tint for an explicit color; undefined for theme (CSS applies --annot-mark). */
export function highlightBackgroundCss(value: unknown): string | undefined {
  const key = normalizeHighlightColor(value)
  if (!key) return undefined
  const def = highlightColorDef(key)
  if (!def.rgb) return undefined
  return `rgba(${def.rgb[0]}, ${def.rgb[1]}, ${def.rgb[2]}, ${def.alpha ?? 0.28})`
}

/** Solid-ish swatch color for the palette buttons; theme swatches are styled in CSS. */
export function highlightSwatchColor(key: HighlightColorKey): string | undefined {
  const normalized = normalizeHighlightColor(key)
  if (!normalized) return undefined
  const def = highlightColorDef(normalized)
  if (!def.rgb) return undefined
  return `rgba(${def.rgb[0]}, ${def.rgb[1]}, ${def.rgb[2]}, 0.82)`
}

export function highlightCssFor(style?: { highlight?: unknown } | null): {
  backgroundColor?: string
  backgroundImage?: 'none'
} {
  const bg = highlightBackgroundCss(style?.highlight)
  return bg ? { backgroundColor: bg, backgroundImage: 'none' } : {}
}