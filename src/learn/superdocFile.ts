/**
 * 超级文档从「节点里的一段 html 字段」变成「files 目录里的真实 .html」之后，
 * 打开文件时需要知道该用哪个查看器。这里用一个 HTML meta 标记做自描述：
 *
 * ```html
 * <meta name="unyra-viewer" content="superdoc">
 * ```
 *
 * 标记跟着文件走，复制、改名、换机器都不会丢；文件节点上的 `data.viewer`
 * 只是画布上的快捷提示，两者有一个就能认出来。
 */

export const SUPERDOC_VIEWER_META = 'unyra-viewer'
export const SUPERDOC_VIEWER_VALUE = 'superdoc'

const MARKER_RE =
  /<meta\b[^>]*\bname\s*=\s*(?:"unyra-viewer"|'unyra-viewer'|unyra-viewer)[^>]*>/i

const MARKER =
  `<meta name="${SUPERDOC_VIEWER_META}" content="${SUPERDOC_VIEWER_VALUE}">`

/** 这份 HTML 是否声明自己是超级文档（meta 大小写 / 属性顺序都不敏感） */
export function isSuperdocHtml(html: string): boolean {
  const head = html.slice(0, 4096)
  const tag = MARKER_RE.exec(head)?.[0] ?? ''
  if (!tag) return false
  return new RegExp(`\\bcontent\\s*=\\s*(?:"${SUPERDOC_VIEWER_VALUE}"|'${SUPERDOC_VIEWER_VALUE}'|${SUPERDOC_VIEWER_VALUE}\\b)`, 'i').test(tag)
}

/**
 * 给一份 HTML 补上超级文档标记；已经有就原样返回。
 *
 * 不重排整份文档：只在 `<head>` 后插一行。没有 `<head>` 时按 HTML 的容错规则
 * 补一个；连 `<html>` 都没有的片段则包成完整文档——超级文档本来要求完整文档，
 * 但迁移旧数据时不能因为一个壳不完整就把正文丢掉。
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

/** 空超级文档的合法壳：打开是一张空白页，不会 404 */
export function emptySuperdocHtml(title = '超级文档'): string {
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
