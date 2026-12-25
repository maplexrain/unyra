/**
 * After a superdoc changed from 'an html field inside a node' to 'a real .html in the
 * files directory', opening the file needs to know which viewer to use. Here a single
 * HTML meta tag makes it self-describing:
 *
 * ```html
 * <meta name="unyra-viewer" content="superdoc">
 * ```
 *
 * The tag travels with the file and survives copy, rename, and moving machines; the
 * node's `data.viewer` on canvas is only a quick hint, and either one suffices to
 * recognize it.
 */

export const SUPERDOC_VIEWER_META = 'unyra-viewer'
export const SUPERDOC_VIEWER_VALUE = 'superdoc'

const MARKER_RE =
  /<meta\b[^>]*\bname\s*=\s*(?:"unyra-viewer"|'unyra-viewer'|unyra-viewer)[^>]*>/i

const MARKER =
  `<meta name="${SUPERDOC_VIEWER_META}" content="${SUPERDOC_VIEWER_VALUE}">`

/** Whether this HTML declares itself a superdoc (meta tag and attribute order are case/order-insensitive) */
export function isSuperdocHtml(html: string): boolean {
  const head = html.slice(0, 4096)
  const tag = MARKER_RE.exec(head)?.[0] ?? ''
  if (!tag) return false
  return new RegExp(`\\bcontent\\s*=\\s*(?:"${SUPERDOC_VIEWER_VALUE}"|'${SUPERDOC_VIEWER_VALUE}'|${SUPERDOC_VIEWER_VALUE}\\b)`, 'i').test(tag)
}

/**
 * Add the superdoc marker to an HTML; if already present, return it verbatim.
 *
 * The whole document is not rearranged: only one line is inserted after `<head>`. When
 * there is no `<head>`, one is added per HTML's fault-tolerance rules; a fragment without
 * even `<html>` is wrapped into a complete document — a superdoc requires a complete
 * document by design, but legacy data migration must not drop the body just because the
 * shell is incomplete.
 */
export function withSuperdocMarker(html: string): string {
  if (isSuperdocHtml(html)) return html
  const headOpen = /<head\b[^>]*>/i.exec(html)
  if (headOpen) {
    const at = headOpen.index + headOpen[0].length
    return html.slice(0, at) + MARKER + html.slice(at)
  }
  const htmlOpen = /<html\b[^>]*>/i.exec(html)
  if (htmlOpen) {
    const at = htmlOpen.index + htmlOpen[0].length
    return html.slice(0, at) + `<head>${MARKER}</head>` + html.slice(at)
  }
  const head = `<head><meta charset="utf-8">${MARKER}</head>`
  if (/<!doctype\b/i.test(html)) {
    return `${head}${html}`
  }
  return `<!doctype html>\n<html lang="zh-CN">${head}<body>\n${html}\n</body></html>\n`
}

/** Valid shell for an empty superdoc: opening shows a blank page, not a 404 */
export function emptySuperdocHtml(title = 'Super Doc'): string {
  const safeTitle = title.replace(/[<>&]/g, (c) =>
    c === '<' ? '&lt;' : c === '>' ? '&gt;' : '&amp;',
  )
  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
${MARKER}
<title>${safeTitle}</title>
</head>
<body></body>
</html>
`
}
