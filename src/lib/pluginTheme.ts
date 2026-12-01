/**
 * `unyra.theme`：把应用主题令牌交给插件。
 *
 * 颜色值返回 `var(--color-*)` 引用而不是当场解析出的十六进制：插件把值塞进
 * inline style / CSS 变量后，应用切主题时浏览器直接重算，插件不用监听、也不会
 * 出现「插件还是旧配色」的中间态。需要具体值时用 `cssVar(name, fallback)`。
 *
 * 字体、圆角同理；`mode` / `isDark()` / `subscribe` 给需要按主题做分支的 UI。
 */
import type { PluginTheme, PluginThemeColors } from './pluginApi'

const COLORS: PluginThemeColors = {
  canvas: 'var(--color-paper)',
  canvasDeep: 'var(--color-paper-deep)',
  card: 'var(--color-card)',
  sunken: 'var(--color-sunken)',
  inset: 'var(--color-inset)',
  elevated: 'var(--color-elevated)',
  code: 'var(--color-code)',
  text: 'var(--color-ink)',
  textStrong: 'var(--color-ink-strong)',
  textSoft: 'var(--color-ink-soft)',
  textFaint: 'var(--color-ink-faint)',
  border: 'var(--color-line)',
  borderStrong: 'var(--color-line-strong)',
  accent: 'var(--color-seal)',
  accentStrong: 'var(--color-seal-deep)',
  success: 'var(--color-ok)',
  successStrong: 'var(--color-ok-deep)',
  successText: 'var(--color-ok-text)',
  warning: 'var(--color-warn)',
  warningStrong: 'var(--color-warn-deep)',
  danger: 'var(--color-seal-deep)',
  mask: 'var(--color-mask)',
  scroll: 'var(--color-scroll)',
  quoteText: 'var(--color-quote-ink)',
  mark: 'var(--color-mark)',
}

const FONTS = {
  sans: 'var(--font-sans)',
  mono: 'var(--font-mono)',
}

const RADIUS = {
  sm: '6px',
  md: '9px',
  lg: '14px',
}

function rootOf(): HTMLElement | null {
  return typeof document === 'undefined' ? null : document.documentElement
}

function themeMode(): string {
  return rootOf()?.dataset.theme || 'light'
}

function isDark(): boolean {
  const root = rootOf()
  if (!root) return false
  try {
    return getComputedStyle(root).colorScheme === 'dark'
  } catch {
    return false
  }
}

function cssVar(name: string, fallback?: string): string {
  const clean = name.trim()
  if (!clean) return ''
  const variable = clean.startsWith('--') ? clean : '--' + clean
  return fallback ? `var(${variable}, ${fallback})` : `var(${variable})`
}

function subscribe(listener: () => void): () => void {
  const root = rootOf()
  if (!root || typeof MutationObserver === 'undefined') return () => undefined
  const observer = new MutationObserver(() => listener())
  observer.observe(root, {
    attributes: true,
    attributeFilter: ['data-theme', 'data-has-custom-bg', 'data-has-text-stroke', 'style', 'class'],
  })
  return () => observer.disconnect()
}

const THEME: PluginTheme = {
  colors: Object.freeze(COLORS),
  fonts: Object.freeze(FONTS),
  radius: Object.freeze(RADIUS),
  get mode() {
    return themeMode()
  },
  isDark,
  cssVar,
  subscribe,
}

/** 所有插件共用同一份只读主题对象。 */
export function pluginTheme(): PluginTheme {
  return THEME
}
