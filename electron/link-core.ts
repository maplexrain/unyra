/**
 * External-link decisions: when a link is clicked, whether the app handles it itself, hands it to the
 * system browser, or blocks it outright.
 *
 * Why this layer exists: markdown links are `<a href="https://…">` (**no target**), and clicking one
 * is a main-frame navigation. Without a block, the whole app UI would be pushed away by that web
 * page, and the user sees exactly "the external link opened inside the app". This file provides the
 * pure decision (pinned by test cases); the actual blocking lives in hardenLinks in
 * electron/main.ts.
 */

/** allow = the app handles it itself (reload, in-page anchor, app's own pages); open = hand to the system browser; block = block */
export type LinkAction = 'allow' | 'open' | 'block'

/** Protocols that can go to the system browser: http/https are web pages, mailto is email (the system picks the mail client) */
const OPENABLE = new Set(['http:', 'https:', 'mailto:'])

function parse(raw: string): URL | null {
  try {
    return new URL(String(raw ?? ''))
  } catch {
    return null
  }
}

/**
 * What to do with this navigation.
 *
 * current is the address of the page **initiating** the navigation (main or subframe); target is
 * where the link points. The order is deliberate: allow "the app itself" first, then "system
 * browser", block everything else — file:, data:, blob:, about:, llm-proxy:, and in-app schemes
 * such as unyra:file: must not be carried off by web navigation (the renderer intercepts those
 * links itself; this is the fallback guard).
 */
export function linkAction(current: string, target: string): LinkAction {
  const raw = String(target ?? '').trim()
  if (!raw) return 'block'
  // In-page anchor: navigation within the same document (address differs only by hash); allow
  if (raw.startsWith('#')) return 'allow'
  const url = parse(raw) ?? parse(joinUrl(current, raw))
  if (!url) return 'block'
  const cur = parse(current)

  // When the target is file://, allow only "the same file" (reload in packaged runs); block any other file:.
  // Note the criterion looks only at the **target** protocol: when the app itself runs under file://, external links are still http(s) and must pass through as usual
  if (url.protocol === 'file:') {
    return cur && url.href === cur.href ? 'allow' : 'block'
  }
  // The app's own pages (same origin and protocol): reload and Vite full-page hot reload both take this path
  if (cur && url.protocol === cur.protocol && url.origin === cur.origin && url.origin !== 'null') return 'allow'
  if (OPENABLE.has(url.protocol)) return 'open'
  return 'block'
}

/** Whether this URL can go to the system browser (one more check before openExternal; do not hand file: etc. to the system) */
export function canOpenExternal(url: string): boolean {
  const u = parse(url)
  return !!u && OPENABLE.has(u.protocol)
}

function joinUrl(base: string, rel: string): string {
  try {
    return new URL(rel, base || undefined).toString()
  } catch {
    return ''
  }
}
