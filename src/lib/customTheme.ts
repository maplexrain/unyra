/**
 * User-created color themes.
 *
 * A custom theme is a small, deliberately limited palette rather than a full copy of every
 * CSS token: the six colors a reader actually recognizes (paper / card / ink / muted ink /
 * border / accent). Everything else — deeper paper, strong ink, faint ink, hover borders,
 * nested surfaces, scrollbars — is derived here so a theme stays coherent without asking
 * the user to fill in twenty color pickers.
 *
 * The palette is emitted as a `:root[data-theme][data-custom-theme]` block. The base
 * `data-theme` is still `light` or `dark`, so all existing light/dark companion rules
 * (code highlighting, annotations, scrim, selection) keep working; only the core tokens
 * are overridden by the custom block.
 */

import { t } from '../i18n'

export interface CustomThemeColors {
  /** Page background / the paper the app is printed on */
  paper: string
  /** Cards, bubbles and raised surfaces */
  card: string
  /** Primary text */
  ink: string
  /** Secondary text, captions and hints */
  muted: string
  /** Hairlines and dividers */
  line: string
  /** Brand / focus / selection accent */
  accent: string
}

export interface CustomTheme {
  id: string
  name: string
  /** Light-on-dark family; decides color-scheme and which companion rules apply */
  dark: boolean
  colors: CustomThemeColors
}

export const CUSTOM_THEME_COLOR_KEYS = [
  'paper',
  'card',
  'ink',
  'muted',
  'line',
  'accent',
] as const

/** Keep the settings file and the theme grid bounded. */
export const CUSTOM_THEME_MAX = 32

/**
 * Name budget for a custom theme: 24 **UTF-8 bytes**, not characters.
 *
 * The unit matters because a share code (lib/themeCodec) carries the name as raw bytes: 24 CJK
 * characters are 72 bytes and would stretch a code to ~127 characters, while 24 ASCII letters
 * stay around 63. Cutting here keeps the editor, the stored value and the code in agreement.
 */
export const THEME_NAME_MAX_BYTES = 24

/** Trim a theme name to `THEME_NAME_MAX_BYTES`, cutting on a code-point boundary so UTF-8 stays valid. */
export function truncateThemeName(name: string): string {
  const trimmed = name.trim()
  const encoder = new TextEncoder()
  if (encoder.encode(trimmed).length <= THEME_NAME_MAX_BYTES) return trimmed
  let out = ''
  let used = 0
  for (const char of trimmed) {
    const size = encoder.encode(char).length
    if (used + size > THEME_NAME_MAX_BYTES) break
    out += char
    used += size
  }
  return out
}

export type CustomThemeColorKey = (typeof CUSTOM_THEME_COLOR_KEYS)[number]

/** Light defaults are the app's own paper/ink family; dark defaults use the built-in dark set. */
export const CUSTOM_THEME_LIGHT_DEFAULTS: CustomThemeColors = {
  paper: '#f5f2eb',
  card: '#fffdf7',
  ink: '#2e2a25',
  muted: '#6e665b',
  line: '#e4ddcd',
  accent: '#a8432f',
}

export const CUSTOM_THEME_DARK_DEFAULTS: CustomThemeColors = {
  paper: '#17150f',
  card: '#1e1b16',
  ink: '#e6e0d4',
  muted: '#a89e90',
  line: '#332e26',
  accent: '#d0705a',
}

export function defaultCustomThemeColors(dark: boolean): CustomThemeColors {
  return { ...(dark ? CUSTOM_THEME_DARK_DEFAULTS : CUSTOM_THEME_LIGHT_DEFAULTS) }
}

const HEX = /^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i

/** Normalize a user-entered hex color to lowercase `#rrggbb`; invalid input returns fallback. */
export function normalizeHexColor(value: unknown, fallback = ''): string {
  if (typeof value !== 'string') return fallback
  let text = value.trim()
  if (!HEX.test(text)) return fallback
  if (text.length === 4) {
    text = '#' + [...text.slice(1)].map((ch) => ch + ch).join('')
  }
  return text.toLowerCase()
}

function rgbOf(hex: string): [number, number, number] {
  const value = normalizeHexColor(hex, '#000000')
  return [
    Number.parseInt(value.slice(1, 3), 16),
    Number.parseInt(value.slice(3, 5), 16),
    Number.parseInt(value.slice(5, 7), 16),
  ]
}

function hexOf(r: number, g: number, b: number): string {
  const part = (n: number): string => Math.round(Math.min(255, Math.max(0, n))).toString(16).padStart(2, '0')
  return `#${part(r)}${part(g)}${part(b)}`
}

/** Mix two opaque colors; `ratio` is the weight of `b` (0 = a, 1 = b). */
export function mixHex(a: string, b: string, ratio: number): string {
  const t = Math.min(1, Math.max(0, ratio))
  const [ar, ag, ab] = rgbOf(a)
  const [br, bg, bb] = rgbOf(b)
  return hexOf(ar + (br - ar) * t, ag + (bg - ag) * t, ab + (bb - ab) * t)
}

export function rgbaOf(hex: string, alpha: number): string {
  const [r, g, b] = rgbOf(hex)
  return `rgba(${r}, ${g}, ${b}, ${Math.min(1, Math.max(0, alpha))})`
}

/** Relative luminance, used only to warn about unreadable text/paper pairs. */
export function luminanceOf(hex: string): number {
  const [r, g, b] = rgbOf(hex).map((v) => {
    const c = v / 255
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
  })
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}

/** WCAG contrast ratio between two opaque colors (1 = identical, 21 = black/white). */
export function contrastRatio(a: string, b: string): number {
  const la = luminanceOf(a)
  const lb = luminanceOf(b)
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05)
}

function textOf(raw: unknown, fallback: string, max: number): string {
  if (typeof raw !== 'string') return fallback
  const text = raw.trim().slice(0, max)
  return text || fallback
}

/**
 * Normalize persisted themes. Invalid colors fall back per field, duplicate ids get a
 * suffix, and the list is capped so a corrupted setting file cannot make startup slow.
 */
export function normalizeCustomThemes(raw: unknown): CustomTheme[] {
  if (!Array.isArray(raw)) return []
  const seen = new Set<string>()
  const out: CustomTheme[] = []
  for (const [index, item] of raw.slice(0, CUSTOM_THEME_MAX).entries()) {
    if (!item || typeof item !== 'object') continue
    const record = item as Record<string, unknown>
    const dark = record.dark === true
    const fallback = defaultCustomThemeColors(dark)
    const rawColors = record.colors && typeof record.colors === 'object'
      ? record.colors as Record<string, unknown>
      : {}
    let id = textOf(record.id, '', 80)
    if (!id || seen.has(id)) {
      const base = id || `custom-${index + 1}`
      let suffix = 2
      while (seen.has(`${base}-${suffix}`)) suffix++
      id = `${base}-${suffix}`
    }
    seen.add(id)
    out.push({
      id,
      name: truncateThemeName(textOf(record.name, t('Untitled theme'), 24)),
      dark,
      colors: {
        paper: normalizeHexColor(rawColors.paper, fallback.paper),
        card: normalizeHexColor(rawColors.card, fallback.card),
        ink: normalizeHexColor(rawColors.ink, fallback.ink),
        muted: normalizeHexColor(rawColors.muted, fallback.muted),
        line: normalizeHexColor(rawColors.line, fallback.line),
        accent: normalizeHexColor(rawColors.accent, fallback.accent),
      },
    })
  }
  return out
}

export function newCustomThemeId(): string {
  return `custom-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`
}

/**
 * Core token values for a custom theme. Values are concrete colors: the style block does not
 * depend on color-mix support, and super-doc / export code can read them through
 * getComputedStyle like any built-in theme.
 */
export function customThemePalette(theme: CustomTheme): Record<string, string> {
  const { paper, card, ink, muted, line, accent } = theme.colors
  const dark = theme.dark
  const paperDeep = dark ? mixHex(paper, '#000000', 0.16) : mixHex(paper, ink, 0.05)
  const inkStrong = dark ? mixHex(ink, '#ffffff', 0.3) : mixHex(ink, '#000000', 0.25)
  const inkFaint = mixHex(muted, paper, 0.45)
  const lineStrong = dark ? mixHex(line, '#ffffff', 0.12) : mixHex(line, '#000000', 0.12)
  const mask = dark ? '#000000' : inkStrong
  const sealDeep = dark ? mixHex(accent, '#ffffff', 0.28) : mixHex(accent, '#000000', 0.16)
  const sunken = dark ? mixHex(paper, '#000000', 0.16) : mixHex(paper, ink, 0.025)
  const inset = dark ? mixHex(paper, '#000000', 0.28) : mixHex(paper, ink, 0.07)
  const elevated = dark ? mixHex(card, '#ffffff', 0.04) : mixHex(card, '#ffffff', 0.35)
  const code = dark ? mixHex(paper, '#000000', 0.22) : mixHex(paper, ink, 0.06)
  const quoteInk = mixHex(ink, paper, 0.18)
  const mark = dark ? mixHex(accent, paper, 0.62) : mixHex(accent, paper, 0.82)
  const scroll = mixHex(ink, paper, dark ? 0.8 : 0.83)
  const scrollStrong = mixHex(ink, paper, dark ? 0.68 : 0.7)

  return {
    '--raw-paper': paper,
    '--raw-paper-deep': paperDeep,
    '--raw-card': card,
    '--color-paper': paper,
    '--color-paper-deep': paperDeep,
    '--color-card': card,
    '--color-ink': ink,
    '--color-ink-strong': inkStrong,
    '--color-ink-soft': muted,
    '--color-ink-faint': inkFaint,
    '--color-line': line,
    '--color-line-strong': lineStrong,
    '--color-mask': mask,
    '--color-seal': accent,
    '--color-seal-deep': sealDeep,
    '--color-sunken': sunken,
    '--color-inset': inset,
    '--color-elevated': elevated,
    '--color-code': code,
    '--color-quote-ink': quoteInk,
    '--color-mark': mark,
    '--color-scroll': scroll,
    '--color-scroll-strong': scrollStrong,
  }
}

/** Style block for one custom theme; the base data-theme supplies all non-core tokens. */
export function customThemeCss(theme: CustomTheme): string {
  const palette = customThemePalette(theme)
  const declarations = Object.entries(palette)
    .map(([name, value]) => `${name}:${value};`)
    .join('')
  const selection = rgbaOf(theme.colors.accent, 0.24)
  const selectionInk = palette['--color-ink-strong']
  return (
    `:root[data-theme][data-custom-theme]{${declarations}}` +
    `:root[data-custom-theme] ::selection{background-color:${selection};color:${selectionInk}}` +
    `:root[data-custom-theme] ::highlight(vim-selection){background-color:${rgbaOf(theme.colors.accent, 0.28)};color:${selectionInk}}`
  )
}