/**
 * Appearance settings: theme mode + body text size scale.
 *
 * UI language isn't here: it follows the machine (appdata's global.yaml, see
 * lib/uiLocale), a global setting that doesn't belong to any user config.
 *
 * It sits with AI settings in the user's setting.yaml (see lib/userSettings), each
 * owning one slice, independent — changing the theme doesn't touch the provider key.
 * The theme resolves to data-theme on documentElement, and CSS variables reskin from
 * that; explicit themes land as-is, while 'follow system' resolves only between light /
 * dark (listening to prefers-color-scheme, taking effect on system switch immediately).
 * The size scale is changed from the note area via Ctrl + wheel (see NodeNote); this
 * file only owns read/write and clamping.
 *
 * User-level: after switching users, lib/boot.ts reloads the config and calls
 * refreshAppearance(); neutral defaults when logged out.
 *
 * The font is unified to a sans-serif (in --font-sans of index.css); no switch is
 * offered anymore.
 */

import { useEffect, useState } from 'react'
import { readUserSettings, writeUserSettings } from './userSettings'
import { syncAppIcon } from './appIcon'
import {
  type CustomBackgroundConfig,
  DEFAULT_CUSTOM_BACKGROUND,
  normalizeCustomBackground,
} from './customBackground'
import {
  customThemeCss,
  normalizeCustomThemes,
  type CustomTheme,
} from './customTheme'

/**
 * Theme values.
 *
 * 'system' isn't a palette but a resolution rule: follow the OS's light/dark
 * preference, resolving only between the **two** light/dark sets (the OS reports only
 * those; other themes have no signal to follow). The rest are explicit palettes:
 * the choice pins to the same-named data-theme variable block in index.css and
 * doesn't change with the system. Adding a built-in theme = one variable block in index.css +
 * one value here. 'custom' is not a CSS block: it resolves through user-created palettes
 * (lib/customTheme), then lands on the light/dark base block so companion rules keep working.
 */
export type BuiltinThemeMode =
  | 'system'
  | 'light'
  | 'dark'
  | 'sepia'
  | 'amber'
  | 'pink'
  | 'blue'
  | 'green'
  | 'purple'
  | 'white'
  | 'graphite'
  | 'navy'
  | 'contrast'
  | 'black'
  | 'cyber'

export type ThemeMode = BuiltinThemeMode | 'custom'

export interface Appearance {
  theme: ThemeMode
  /** Selected custom palette when `theme === 'custom'` */
  customThemeId?: string
  /** User-created palettes; capped and normalized in lib/customTheme */
  customThemes: CustomTheme[]
  /** Body text size scale, 1 = original size; applies only to rendered docs, not the UI itself */
  docScale: number
  /** Edit-mode source text size scale, 1 = original size; adjusted independently from preview-mode size */
  editorScale: number
  /** Global UI font size scale, 1 = original size */
  uiFontScale?: number
  /**
   * Width of the **global floating explorer** (px), default 330 (see
   * EXPLORER_WIDTH_DEFAULT). It doesn't occupy layout; it's a draggable, resizable
   * floating window. Drag the right edge to resize; on release it's written to settings.
   */
  explorerWidth: number
  /** Floating explorer height, in px: 420 ~ 1100, default 750 (see EXPLORER_HEIGHT_*) */
  explorerHeight: number
  /** Top-left of the floating explorer after last drag (px); empty = default to the left edge */
  explorerPos?: { x: number; y: number } | null
  /**
   * Width of the right column (px), default 600 (see AGENT_WIDTH_DEFAULT). It can be
   * dragged by its handle (see LearnWorkspace's drag handle), so like theme and font
   * size it's a user-level setting. It doesn't apply on narrow screens: there the two
   * columns stack vertically, each full width.
   *
   * Note it measures the 'position', not 'which column': the width belongs to the right
   * slot, not the AI chat column — by default the doc is on the left (main slot, see
   * agentLeft), so that slot holds the chat column, yet the width is still this number.
   */
  agentWidth: number
  /**
   * Whether the AI chat column is on the left. **Default false**: doc left (main
   * slot), mentor right; double-click the line between the two columns to swap (see
   * LearnWorkspace's swapSides).
   *
   * Same as agentWidth: the position swaps, not the width. The left slot always fits
   * (taking the remaining width), the right slot stays agentWidth wide; so by default
   * the doc takes the main block and chat lands in the collapsible side bar on the
   * right — that's what 'the original position's width doesn't swap with it' means.
   */
  agentLeft: boolean
  /**
   * Whether the right column is collapsed. **Default false** (expanded).
   *
   * It records the 'position', not 'which column' (same discipline as agentWidth):
   * whether the right side is the doc column or chat column is decided by agentLeft;
   * this switch only collapses **whatever occupies the right slot**, making room for
   * the main area. So after swapping the columns, what collapses is still the right
   * slot — consistent with that handle's semantics, the user needn't re-learn.
   *
   * The collapse animation and the button riding the divider are in LearnWorkspace
   * (that slot's width tweens to 0, content overflow-hidden, so it slides off screen
   * rather than being squashed).
   */
  sideCollapsed: boolean
  /**
   * Text size scale for the chat area (the mentor column's message list), 1 = original
   * size. Stored separately from docScale: the readable widths differ widely between
   * the two, scaling them together would be awkward. Adjusted the same way, Ctrl +
   * wheel (see AgentPanel), so it's also a user-level setting.
   */
  chatScale: number
  /** Global image background and slideshow settings */
  customBg?: CustomBackgroundConfig
  /** Global font family (empty = follow system default) */
  fontFamily?: string
  /** Whether text stroke outline is on */
  textStrokeEnabled?: boolean
  /** Text stroke color (hex color value) */
  textStrokeColor?: string
  /** Text stroke thickness (px, range 0.0 - 1.0) */
  textStrokeWidth?: number
  /** 3D depth strength of the message-bubble card deck (0.4 - 1.6×) */
  cardStackDepth?: number
  /** Card-flip bounce feel */
  cardStackFeel?: CardStackFeel
  /** Flip trajectory: arc drop-in / depth flip / fan deck */
  cardStackMotion?: CardStackMotion
}

export type CardStackFeel = 'soft' | 'crisp' | 'bouncy'
export type CardStackMotion = 'arc' | 'peel' | 'fan'

/** All built-in theme values, order = display order on the settings page: follow system, two base sets, light extensions, dark extensions */
export const THEME_MODES: BuiltinThemeMode[] = [
  'system',
  'light',
  'dark',
  'sepia',
  'amber',
  'pink',
  'blue',
  'green',
  'purple',
  'white',
  'graphite',
  'navy',
  'contrast',
  'black',
  'cyber',
]

export const THEME_LABEL: Record<ThemeMode, string> = {
  system: 'Follow system',
  light: 'Light',
  dark: 'Dark',
  sepia: 'Warm paper',
  amber: 'Amber',
  pink: 'Sakura pink',
  blue: 'Calm blue',
  green: 'Fresh green',
  purple: 'Misty purple',
  white: 'Pure white',
  graphite: 'Graphite',
  navy: 'Night navy',
  contrast: 'High contrast',
  black: 'Pure black',
  cyber: 'Cyber',
  custom: 'Custom',
}

/** Values in the dark family: light-on-dark (decides display semantics such as top-bar icons; in CSS they share one set of accompanying rules) */
const DARK_THEMES: BuiltinThemeMode[] = ['dark', 'graphite', 'navy', 'contrast', 'black', 'cyber']

/** Whether this theme is light-on-dark; custom themes must pass their palette. */
export const isDarkTheme = (mode: ThemeMode, custom?: CustomTheme | null): boolean =>
  mode === 'custom' ? custom?.dark === true : DARK_THEMES.includes(mode)

/**
 * Small swatches on the theme picker: each theme's paper color and accent color,
 * display-only (follow-system shows the light set; which set actually lands is
 * decided by the system preference).
 */
export const THEME_SWATCH: Record<ThemeMode, { paper: string; accent: string }> = {
  system: { paper: '#f5f2eb', accent: '#a8432f' },
  light: { paper: '#f5f2eb', accent: '#a8432f' },
  dark: { paper: '#17150f', accent: '#d0705a' },
  sepia: { paper: '#f2ead7', accent: '#a8432f' },
  amber: { paper: '#faf0e3', accent: '#c56a2e' },
  pink: { paper: '#fbf3f4', accent: '#cf5787' },
  blue: { paper: '#eef3f7', accent: '#3d6da6' },
  green: { paper: '#f1f6ee', accent: '#4f8f45' },
  purple: { paper: '#f2f0f6', accent: '#7e5fb5' },
  white: { paper: '#ffffff', accent: '#a8432f' },
  graphite: { paper: '#1b1b1d', accent: '#c96a58' },
  navy: { paper: '#10141f', accent: '#6f9ed6' },
  contrast: { paper: '#000000', accent: '#f2654a' },
  black: { paper: '#000000', accent: '#d0705a' },
  cyber: { paper: '#0b0e14', accent: '#00d6e8' },
  custom: { paper: '#f5f2eb', accent: '#a8432f' },
}

/** Find one custom palette by id (defaults to the currently selected one). */
export function findCustomTheme(
  appearance: Pick<Appearance, 'customThemes' | 'customThemeId'>,
  id: string | undefined = appearance.customThemeId,
): CustomTheme | null {
  return appearance.customThemes.find((theme) => theme.id === id) ?? null
}

/** Resolve the active custom palette; null when a built-in theme is selected or the palette is gone. */
export function customThemeOf(appearance: Appearance): CustomTheme | null {
  if (appearance.theme !== 'custom') return null
  return findCustomTheme(appearance) ?? appearance.customThemes[0] ?? null
}

export function themeLabelOf(mode: ThemeMode, custom?: CustomTheme | null): string {
  return mode === 'custom' && custom ? custom.name : THEME_LABEL[mode]
}

export function themeSwatchOf(
  mode: ThemeMode,
  custom?: CustomTheme | null,
): { paper: string; accent: string } {
  if (mode === 'custom' && custom) {
    return { paper: custom.colors.paper, accent: custom.colors.accent }
  }
  return THEME_SWATCH[mode]
}

/**
 * Whether the appearance paints light-on-dark. 'system' needs the media query; custom
 * themes carry their own `dark` flag; built-ins are a static list.
 */
export function isDarkAppearance(appearance: Appearance): boolean {
  if (appearance.theme === 'system') return prefersDark()
  if (appearance.theme === 'custom') return customThemeOf(appearance)?.dark === true
  return DARK_THEMES.includes(appearance.theme)
}

/** Adjustable range and feel for the size scale: the doc area and chat area share one set, so both wheeling spots feel the same */
export const DOC_SCALE_MIN = 0.8
export const DOC_SCALE_MAX = 1.8
/** Ratio changed per wheel notch (or one two-finger trackpad pinch) */
export const SCALE_ZOOM_STEP = 1.07
/** How long the ratio hint in the bottom-right stays lit */
export const SCALE_HUD_MS = 1300

/**
 * Right-column width range: narrower won't fit tool cards and code blocks, and the
 * tab row crams together (lower bound 500, the user-pinned value); upper bound 800 —
 * half-and-half chat/doc fits on a wide screen. Default 600: the default layout is
 * 'doc left (main), chat right' (see agentLeft), so these 600px measure the right
 * chat column — it shouldn't be narrower than this. The main doc column takes the
 * remaining width (ample on wide screens), so its actual width is decided by the
 * window; whether the message rail shows also depends on that real width (see
 * RAIL_MIN_WIDTH in AgentPanel).
 */
export const AGENT_WIDTH_MIN = 500
export const AGENT_WIDTH_MAX = 800
export const AGENT_WIDTH_DEFAULT = 600

/**
 * Size range for the global floating explorer.
 *
 * Width 300 ~ 400: narrower won't fit Chinese titles and indentation, wider blocks
 * too much of the body; default 330. Height 420 ~ 1100px: default 750px, not
 * covering the top bar, not pressed to the bottom, leaving room to drag.
 */
export const EXPLORER_WIDTH_MIN = 300
export const EXPLORER_WIDTH_MAX = 400
export const EXPLORER_WIDTH_DEFAULT = 330
export const EXPLORER_HEIGHT_MIN = 420
export const EXPLORER_HEIGHT_MAX = 1100
export const EXPLORER_HEIGHT_DEFAULT = 750

/** Clamp to range and round (same rule as clampAgentWidth: drag gives continuous pixels, store integers) */
export function clampExplorerWidth(v: number): number {
  if (!Number.isFinite(v)) return EXPLORER_WIDTH_DEFAULT
  return Math.round(Math.min(EXPLORER_WIDTH_MAX, Math.max(EXPLORER_WIDTH_MIN, v)))
}

/** Height stored in px; rounded to 1px, so dragging doesn't write a size with a string of decimals to settings */
export function clampExplorerHeight(v: number): number {
  if (!Number.isFinite(v)) return EXPLORER_HEIGHT_DEFAULT
  // Old settings stored vh (30~70): convert once against the current viewport on upgrade, so 60 isn't treated as 60px
  const px = v > 0 && v <= 80
    ? (typeof window === 'undefined' ? EXPLORER_HEIGHT_DEFAULT : (v / 100) * window.innerHeight)
    : v
  return Math.round(Math.min(EXPLORER_HEIGHT_MAX, Math.max(EXPLORER_HEIGHT_MIN, px)))
}

/** Clamp to range and round: drag gives continuous pixels; store integers so the settings file doesn't end up with a string of decimals from dragging */
export function clampAgentWidth(v: number): number {
  if (!Number.isFinite(v)) return AGENT_WIDTH_DEFAULT
  return Math.round(Math.min(AGENT_WIDTH_MAX, Math.max(AGENT_WIDTH_MIN, v)))
}

export const UI_FONT_SCALE_MIN = 0.8
export const UI_FONT_SCALE_MAX = 1.4
export const UI_FONT_SCALE_DEFAULT = 1.0

/** Message-bubble deck: 1.0× depth, crisp flip, arc drop-in */
export const CARD_STACK_DEPTH_MIN = 0.4
export const CARD_STACK_DEPTH_MAX = 1.6
export const CARD_STACK_DEPTH_DEFAULT = 1.0
export const CARD_STACK_FEEL_DEFAULT: CardStackFeel = 'crisp'
export const CARD_STACK_MOTION_DEFAULT: CardStackMotion = 'arc'

export function clampCardStackDepth(v: number): number {
  if (!Number.isFinite(v)) return CARD_STACK_DEPTH_DEFAULT
  return Math.round(Math.min(CARD_STACK_DEPTH_MAX, Math.max(CARD_STACK_DEPTH_MIN, v)) * 100) / 100
}

/** Global UI font size scale */
export function clampUiFontScale(v: number): number {
  if (!Number.isFinite(v)) return UI_FONT_SCALE_DEFAULT
  const clamped = Math.min(UI_FONT_SCALE_MAX, Math.max(UI_FONT_SCALE_MIN, v))
  return Math.round(clamped * 100) / 100
}

export const DEFAULT_APPEARANCE: Appearance = {
  theme: 'system',
  customThemeId: undefined,
  customThemes: [],
  docScale: 1,
  editorScale: 1,
  uiFontScale: 1.0,
  agentWidth: AGENT_WIDTH_DEFAULT,
  explorerWidth: EXPLORER_WIDTH_DEFAULT,
  explorerHeight: EXPLORER_HEIGHT_DEFAULT,
  explorerPos: null,
  // Default: doc left (main slot), chat right (see the note on agentLeft)
  agentLeft: false,
  // Default: both columns expanded; collapsing is a manual action when you want to see more body for a moment
  sideCollapsed: false,
  chatScale: 1,
  customBg: DEFAULT_CUSTOM_BACKGROUND,
  fontFamily: '',
  textStrokeEnabled: false,
  textStrokeColor: '#1f1b17',
  textStrokeWidth: 1.0,
  cardStackDepth: CARD_STACK_DEPTH_DEFAULT,
  cardStackFeel: CARD_STACK_FEEL_DEFAULT,
  cardStackMotion: CARD_STACK_MOTION_DEFAULT,
}

const DEFAULT = DEFAULT_APPEARANCE

/**
 * Clamp to range and round to 0.1%.
 *
 * Rounding keeps the same number converging after repeated conversions instead of
 * getting finer and finer; one decimal remains because each two-finger trackpad
 * pinch delta is tiny (only 0.3% per gesture), and rounding to integer percent
 * would erase it back to the original each time, so the whole gesture would amount
 * to nothing.
 */
function clampScale(v: number, fallback: number): number {
  if (!Number.isFinite(v)) return fallback
  const clamped = Math.min(DOC_SCALE_MAX, Math.max(DOC_SCALE_MIN, v))
  return Math.round(clamped * 1000) / 1000
}

/** Doc body font size (see Ctrl + wheel in NodeNote) */
export function clampDocScale(v: number): number {
  return clampScale(v, DEFAULT.docScale)
}

/** Edit-mode source font size (adjusted separately from preview mode) */
export function clampEditorScale(v: number): number {
  return clampScale(v, DEFAULT.editorScale)
}

/** Chat-area font size (see Ctrl + wheel in AgentPanel): range and rounding rules shared with the body */
export function clampChatScale(v: number): number {
  return clampScale(v, DEFAULT.chatScale)
}

export function normalizeAppearance(raw: unknown): Appearance {
  if (!raw || typeof raw !== 'object') return { ...DEFAULT, customThemes: [] }
  const r = raw as Record<string, unknown>
  const customThemes = normalizeCustomThemes(r.customThemes)
  let customThemeId =
    typeof r.customThemeId === 'string' && customThemes.some((theme) => theme.id === r.customThemeId)
      ? r.customThemeId
      : undefined
  // Deleting the active palette should not leave the app pointing at a missing id.
  if (!customThemeId && customThemes.length) customThemeId = customThemes[0].id
  const theme: ThemeMode =
    r.theme === 'custom'
      ? customThemeId
        ? 'custom'
        : 'system'
      : THEME_MODES.includes(r.theme as BuiltinThemeMode)
        ? (r.theme as BuiltinThemeMode)
        : DEFAULT.theme
  return {
    theme,
    customThemeId,
    customThemes,
    docScale: clampDocScale(typeof r.docScale === 'number' ? r.docScale : DEFAULT.docScale),
    editorScale: clampEditorScale(typeof r.editorScale === 'number' ? r.editorScale : (typeof r.docScale === 'number' ? r.docScale : DEFAULT.editorScale)),
    uiFontScale: clampUiFontScale(typeof r.uiFontScale === 'number' ? r.uiFontScale : DEFAULT.uiFontScale ?? 1.0),
    agentWidth: clampAgentWidth(typeof r.agentWidth === 'number' ? r.agentWidth : DEFAULT.agentWidth),
    // Old settings file has no entry for this: go by the default width
    explorerWidth: clampExplorerWidth(
      typeof r.explorerWidth === 'number' ? r.explorerWidth : DEFAULT.explorerWidth,
    ),
    explorerHeight: clampExplorerHeight(
      typeof r.explorerHeight === 'number' ? r.explorerHeight : DEFAULT.explorerHeight,
    ),
    explorerPos: (() => {
      const p = r.explorerPos as { x?: unknown; y?: unknown } | null
      if (!p || typeof p !== 'object' || typeof p.x !== 'number' || typeof p.y !== 'number') return null
      if (!Number.isFinite(p.x) || !Number.isFinite(p.y)) return null
      return { x: Math.round(p.x), y: Math.round(p.y) }
    })(),
    // Default: doc in main slot (false); chat goes to main slot only if true was explicitly saved
    agentLeft: r.agentLeft === true,
    // Same discipline: if absent from the old settings file, go by 'expanded'
    sideCollapsed: r.sideCollapsed === true,
    chatScale: clampChatScale(typeof r.chatScale === 'number' ? r.chatScale : DEFAULT.chatScale),
    customBg: normalizeCustomBackground(r.customBg),
    fontFamily: typeof r.fontFamily === 'string' ? r.fontFamily : DEFAULT.fontFamily,
    textStrokeEnabled: r.textStrokeEnabled === true,
    textStrokeColor: typeof r.textStrokeColor === 'string' ? r.textStrokeColor : DEFAULT.textStrokeColor,
    textStrokeWidth:
      typeof r.textStrokeWidth === 'number' && Number.isFinite(r.textStrokeWidth)
        ? Math.round(Math.min(1.0, Math.max(0.0, r.textStrokeWidth)) * 100) / 100
        : DEFAULT.textStrokeWidth,
    cardStackDepth: clampCardStackDepth(
      typeof r.cardStackDepth === 'number' ? r.cardStackDepth : DEFAULT.cardStackDepth ?? CARD_STACK_DEPTH_DEFAULT,
    ),
    cardStackFeel:
      r.cardStackFeel === 'soft' || r.cardStackFeel === 'crisp' || r.cardStackFeel === 'bouncy'
        ? r.cardStackFeel
        : CARD_STACK_FEEL_DEFAULT,
    cardStackMotion:
      r.cardStackMotion === 'arc' || r.cardStackMotion === 'peel' || r.cardStackMotion === 'fan'
        ? r.cardStackMotion
        : CARD_STACK_MOTION_DEFAULT,
  }
}

const normalize = normalizeAppearance

let current: Appearance = { ...DEFAULT }
let media: MediaQueryList | null = null

function prefersDark(): boolean {
  return typeof window !== 'undefined' && window.matchMedia('(prefers-color-scheme: dark)').matches
}

/** Last palette applied: used only to avoid repainting the window icon when nothing visible changed */
let painted: string | null = null

const CUSTOM_THEME_STYLE_ID = 'unyra-custom-theme'

function writeCustomThemeStyle(custom: CustomTheme | null): void {
  if (typeof document === 'undefined') return
  if (!custom) {
    if (typeof document.getElementById === 'function') {
      document.getElementById(CUSTOM_THEME_STYLE_ID)?.remove()
    }
    return
  }
  let style = typeof document.getElementById === 'function'
    ? (document.getElementById(CUSTOM_THEME_STYLE_ID) as HTMLStyleElement | null)
    : null
  const css = customThemeCss(custom)
  if (!style) {
    if (!document.head) return
    style = document.createElement('style')
    style.id = CUSTOM_THEME_STYLE_ID
    document.head.appendChild(style)
  }
  if (style.textContent !== css) style.textContent = css
}

function paint(): void {
  /**
   * Custom palettes still land on the light/dark base block. That keeps every existing
   * light-on-dark companion rule (code highlighting, annotations, scrim) working; the
   * generated style block only overrides the core surface/ink tokens.
   */
  const custom = customThemeOf(current)
  const theme: BuiltinThemeMode =
    current.theme === 'system'
      ? prefersDark() ? 'dark' : 'light'
      : current.theme === 'custom'
        ? custom?.dark ? 'dark' : 'light'
        : current.theme
  document.documentElement.dataset.theme = theme
  if (custom) {
    document.documentElement.dataset.customTheme = custom.id
  } else {
    delete document.documentElement.dataset.customTheme
  }
  writeCustomThemeStyle(custom)

  // Global UI font size scale
  const fontScale = typeof current.uiFontScale === 'number' ? current.uiFontScale : 1.0
  if (Math.abs(fontScale - 1.0) > 0.001) {
    document.documentElement.style.zoom = String(fontScale)
    document.documentElement.style.setProperty('--ui-font-scale', String(fontScale))
  } else {
    document.documentElement.style.removeProperty('zoom')
    document.documentElement.style.removeProperty('--ui-font-scale')
  }

  if (current.customBg?.enabled) {
    document.documentElement.dataset.hasCustomBg = 'true'
    const opacity = current.customBg.uiOpacity ?? 70
    document.documentElement.style.setProperty('--ui-opacity', `${opacity}%`)
  } else {
    delete document.documentElement.dataset.hasCustomBg
    document.documentElement.style.removeProperty('--ui-opacity')
  }

  // Global font
  if (current.fontFamily && current.fontFamily.trim()) {
    document.documentElement.style.setProperty('--font-sans', current.fontFamily)
    document.body.style.fontFamily = current.fontFamily
  } else {
    document.documentElement.style.removeProperty('--font-sans')
    document.body.style.removeProperty('font-family')
  }

  // Text stroke outline
  if (current.textStrokeEnabled) {
    document.documentElement.dataset.hasTextStroke = 'true'
    document.documentElement.style.setProperty('--text-stroke-color', current.textStrokeColor || '#1f1b17')
    const strokeWidth = typeof current.textStrokeWidth === 'number' ? current.textStrokeWidth : 1.0
    document.documentElement.style.setProperty('--text-stroke-width', `${strokeWidth}px`)
  } else {
    delete document.documentElement.dataset.hasTextStroke
    document.documentElement.style.removeProperty('--text-stroke-color')
    document.documentElement.style.removeProperty('--text-stroke-width')
  }

  /*
   * Window / taskbar / tray icons switch together with the theme's accent and paper
   * colors (renderer-side recoloring, see lib/appIcon): best effort.
   *
   * **Sync only when the resolved theme actually changed**: setAppearance is the main
   * 'change appearance' entry, yet right-column collapse/expand and column widths all
   * go through it — resetting the icons every time means one IPC (a 64×64 PNG
   * payload) for something that didn't change, a wasted hitch.
   */
  const iconKey = custom
    ? `custom:${custom.id}:${custom.colors.paper}:${custom.colors.accent}`
    : theme
  if (painted === iconKey) return
  painted = iconKey
  const swatch = custom
    ? { paper: custom.colors.paper, accent: custom.colors.accent }
    : THEME_SWATCH[theme]
  void syncAppIcon(swatch.accent, swatch.paper)
}

function ensureMedia(): void {
  if (media || typeof window === 'undefined') return
  media = window.matchMedia('(prefers-color-scheme: dark)')
  media.addEventListener('change', () => {
    if (current.theme === 'system') paint()
  })
}

export function loadAppearance(): Appearance {
  return normalize(readUserSettings('appearance'))
}

export function saveAppearance(a: Appearance): void {
  writeUserSettings('appearance', a)
}

/*
 * Subscribe: appearance is module-level state (not through React); components that
 * care about it subscribe themselves. Only the few places that must reflect on
 * change immediately need it; other components are fine reading a one-off snapshot.
 */
const listeners = new Set<() => void>()

export function subscribeAppearance(cb: () => void): () => void {
  listeners.add(cb)
  return () => {
    listeners.delete(cb)
  }
}

/** Apply and persist; called on every settings-panel change, WYSIWYG */
export function setAppearance(a: Appearance): void {
  current = normalize(a)
  saveAppearance(current)
  paint()
  for (const cb of [...listeners]) cb()
}

/** Read appearance in a component; re-render together when it changes */
export function useAppearance(): Appearance {
  const [value, setValue] = useState(getAppearance)
  useEffect(() => subscribeAppearance(() => setValue(getAppearance())), [])
  return value
}

/**
 * Re-read and apply appearance under the current scope.
 * Called at startup, after login / switching users / logout (see lib/boot.ts): let
 * the theme follow the user; use defaults when logged out.
 */
export function refreshAppearance(): void {
  current = loadAppearance()
  ensureMedia()
  paint()
}

export function getAppearance(): Appearance {
  return current
}
