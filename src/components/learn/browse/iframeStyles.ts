/**
 * Style bridge for same-origin iframe browse surfaces (HTML preview / EPUB chapters).
 *
 * The iframe keeps its own document stylesheet isolation (an EPUB or local HTML page must
 * render exactly as authored), so only the annotation mark + hover-popover stylesheets are
 * copied into the frame, plus the host's resolved CSS custom properties (theme colors and
 * annotation tip metrics). Popups rendered inside the frame then look and measure like the
 * app's own hover cards.
 */
import annotationCss from '../../../styles/annotation.css?raw'
import annotationTipCss from '../../../styles/annotation-tip.css?raw'

const STYLE_ATTR = 'data-moji-browse-style'
const FRAME_CSS = `${annotationCss}\n${annotationTipCss}`

let cachedVars: Record<string, string> | null = null
let cachedThemeKey = ''

function hostCustomVars(themeKey: string): Record<string, string> {
  if (cachedVars && cachedThemeKey === themeKey) return cachedVars
  const out: Record<string, string> = {}
  if (typeof document !== 'undefined') {
    const cs = getComputedStyle(document.documentElement)
    for (let i = 0; i < cs.length; i++) {
      const name = cs.item(i)
      if (name.startsWith('--')) out[name] = cs.getPropertyValue(name)
    }
  }
  cachedVars = out
  cachedThemeKey = themeKey
  return out
}

/** Resolve the current theme once; call `resetIframeStyleCache()` after a theme switch */
export function resetIframeStyleCache(): void {
  cachedVars = null
  cachedThemeKey = ''
}

export function prepareIframeDocument(doc: Document): void {
  const html = doc.documentElement
  if (!html) return
  if (doc.head && !doc.head.querySelector(`style[${STYLE_ATTR}]`)) {
    const style = doc.createElement('style')
    style.setAttribute(STYLE_ATTR, '1')
    style.textContent = FRAME_CSS
    doc.head.appendChild(style)
  }
  // Mirror the host theme attribute so any `[data-theme]` selectors copied in the future apply.
  const themeKey = typeof document !== 'undefined' ? (document.documentElement.dataset.theme ?? '') : ''
  if (themeKey) html.dataset.theme = themeKey
  const vars = hostCustomVars(themeKey)
  for (const [name, value] of Object.entries(vars)) {
    if (value) html.style.setProperty(name, value)
  }
}