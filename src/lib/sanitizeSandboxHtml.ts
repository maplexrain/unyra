/**
 * Sanitize HTML before handing it to a sandboxed iframe (`sandbox="allow-same-origin"`, no
 * `allow-scripts`). The browser still parses event-handler attributes / javascript: URLs; when a
 * selection click or load touches one, Chromium logs
 * `Blocked script execution in 'about:srcdoc' because ... 'allow-scripts' is not set`.
 * Remove executable surfaces at the DOM level so the reading page and live preview stay quiet and
 * never depend on regexes catching malformed script markup.
 */
export function sanitizeSandboxHtml(raw: string): string {
  if (!raw) return ''
  if (typeof DOMParser === 'undefined') {
    return raw
      .replace(/<script\b[^<]*(?:(?!<\/script>)<[^<]*)*<\/script>/gi, '')
      .replace(/<link\b[^>]*\brel=["']?(?:modulepreload|preload)["']?[^>]*>/gi, '')
      .replace(/\son[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '')
  }
  const doc = new DOMParser().parseFromString(raw, 'text/html')
  doc.querySelectorAll('script, noscript').forEach((el) => el.remove())
  doc.querySelectorAll('link').forEach((el) => {
    const rel = (el.getAttribute('rel') ?? '').toLowerCase()
    if (rel === 'modulepreload' || rel === 'preload') el.remove()
  })
  doc.querySelectorAll('meta').forEach((el) => {
    if ((el.getAttribute('http-equiv') ?? '').toLowerCase() === 'refresh') el.remove()
  })
  doc.querySelectorAll('*').forEach((el) => {
    for (const attr of Array.from(el.attributes)) {
      const name = attr.name.toLowerCase()
      if (name.startsWith('on')) {
        el.removeAttribute(attr.name)
        continue
      }
      if (name === 'srcdoc') {
        el.removeAttribute(attr.name)
        continue
      }
      if (
        (name === 'href' || name === 'xlink:href' || name === 'src' || name === 'action' || name === 'formaction') &&
        /^\s*(?:javascript|vbscript):/i.test(attr.value)
      ) {
        el.removeAttribute(attr.name)
      }
    }
  })
  const doctype = doc.doctype ? `<!doctype ${doc.doctype.name}>` : '<!doctype html>'
  return `${doctype}${doc.documentElement.outerHTML}`
}