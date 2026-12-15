/**
 * Ask the page "who is this page" at card creation time: title + site icon address.
 *
 * Why a separate query is needed: title and favicon normally arrive via page events
 * (`page-title-updated` / `page-favicon-updated`, see components/learn/web/WebPage), but
 * "right-click → generate node" happens long after the page finished loading, so those
 * two events do not fire again. Relying on events alone leaves the card with only the
 * fallback domain recorded at creation.
 *
 * Read-only, does not modify the page: queries link[rel~=icon] and document.title,
 * resolving relative addresses to absolute. The icon with sizes wins (usually high-res),
 * otherwise the last one (later-written HTML overrides earlier ones); if none, fall back
 * to /favicon.ico at the site root — the most common spot, and it is fine if it is not
 * grabbed (grabIcon gives up).
 */

export interface PageIdentity {
  title?: string
  icon?: string
}

/** Expression injected into the guest; returns `{ title, icon }` (empty strings when unavailable) */
export function buildPageIdentityScript(): string {
  return `(() => {
    try {
      const abs = (href) => {
        try { return href ? new URL(href, location.href).href : '' } catch (e) { return '' }
      }
      const links = Array.prototype.slice
        .call(document.querySelectorAll('link[rel]'))
        .filter((l) => /(^|\\s)icon(\\s|$)/i.test(l.getAttribute('rel') || ''))
        .map((l) => ({ href: abs(l.getAttribute('href')), sizes: l.getAttribute('sizes') || '' }))
        .filter((l) => !!l.href)
      const sized = links.find((l) => /\\d/.test(l.sizes))
      const icon = (sized || links[links.length - 1] || {}).href || abs('/favicon.ico')
      return { title: (document.title || '').trim(), icon }
    } catch (e) {
      return { title: '', icon: '' }
    }
  })()`
}
