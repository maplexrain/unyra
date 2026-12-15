/**
 * The **theme variable list** available to super-docs, plus 'the values of these variables under the
 * current theme'.
 *
 * Why the list is static: the iframe (srcdoc) is an independent document that does not inherit the
 * parent page's custom properties, and the sandbox (no allow-same-origin) keeps the host from reading
 * its DOM — so the theme must be **injected** as a `:root{…}` block when composing srcDoc, and a
 * fresh copy is pushed over postMessage on theme switch.
 * An injection must list variable names; counting them live from CSSOM (the --* properties in
 * document.styleSheets) hits cross-origin restrictions in the packaged build (file://) and is
 * unreliable. The list is therefore pinned here; the scripts probe compares it line by line against
 * index.css (see themeTokensTests in scripts/agent-ops.test.ts) — if variables are added or removed
 * from the theme and this list is forgotten, the probe goes red on the spot.
 *
 * **Values are always live**: themeCss() reads from documentElement on every call — getComputedStyle
 * gives the current theme's value by the :root[data-theme] cascade winner, so a super-doc that was
 * generated in light mode and now switched to dark follows along, rather than staying at the moment of
 * generation.
 */

/** The list must match index.css's @theme (plus --scrim on :root) */
export const THEME_VAR_NAMES: readonly string[] = [
  // Paper and ink
  '--color-paper',
  '--color-paper-deep',
  '--color-card',
  '--raw-paper',
  '--raw-paper-deep',
  '--raw-card',
  '--color-ink',
  '--color-ink-strong',
  '--color-ink-soft',
  '--color-ink-faint',
  '--color-line',
  '--color-line-strong',
  '--color-mask',
  // Seal red and semantic colors
  '--color-seal',
  '--color-seal-deep',
  '--color-ok',
  '--color-ok-deep',
  '--color-ok-text',
  '--color-warn',
  '--color-warn-deep',
  // Surface elevation
  '--color-sunken',
  '--color-inset',
  '--color-elevated',
  '--color-code',
  '--color-quote-ink',
  '--color-mark',
  '--color-bubble-user',
  '--color-bubble-agent',
  '--color-scroll',
  '--color-scroll-strong',
  // Code block syntax highlighting (scope → token type → this group of variables; see src/syntax and index.css)
  '--color-code-comment',
  '--color-code-string',
  '--color-code-number',
  '--color-code-keyword',
  '--color-code-function',
  '--color-code-type',
  '--color-code-variable',
  '--color-code-tag',
  '--color-code-builtin',
  '--color-code-meta',
  '--color-code-punct',
  '--color-code-invalid',
  // Annotation palette and highlighter marks
  '--color-anno-blue',
  '--color-anno-purple',
  '--color-anno-hl',
  '--color-anno-hl-hover',
  '--color-anno-note-hl',
  '--color-anno-note-hl-hover',
  // Scrim (dimmed overlay for modal / drawer)
  '--scrim',
  // Fonts
  '--font-sans',
  '--font-mono',
]

/**
 * One `:root{…}` style block of these variables under the current theme; empty string when none can
 * be read (the caller then does not inject — the super-doc falls back to its own palette, which is no
 * worse).
 */
export function themeCssBlock(): string {
  try {
    const style = getComputedStyle(document.documentElement)
    const decls = THEME_VAR_NAMES.map((name) => {
      const value = style.getPropertyValue(name).trim()
      return value ? `${name}:${value};` : ''
    }).join('')
    return decls ? `:root{${decls}}` : ''
  } catch {
    return ''
  }
}
