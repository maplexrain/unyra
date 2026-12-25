/**
 * Local file path ↔ in-app URL conversion.
 *
 * The renderer must never hand a bare local absolute path (or a `file://` URL) straight
 * to an `<a href>`: production pages load over `file://`, and Chromium refuses a main-frame
 * navigation to a local file — the reported `Not allowed to load local resource: file:///C:/…`
 * error. Body links to a local file are instead emitted as `unyra:file/<encoded path>`, the
 * same intercepted-protocol convention as `unyra:nodes` / `unyra:super`; on click the
 * renderer intercepts the link and opens the file in-app (local tab / media preview).
 *
 * Pure functions only: no DOM, no Electron / store dependency, so the parsing rules stay
 * unit-testable in isolation.
 */

/** In-app scheme carrying a local file's absolute path */
export const LOCAL_FILE_SCHEME = 'unyra:file'

/** Legacy alias accepted on parse (older replies / stored docs may carry it) */
const LEGACY_FILE_SCHEME = 'moji:file'

/** Windows drive-letter root: `C:/`, `C:\` */
const DRIVE_RE = /^[a-zA-Z]:[\\/]/

/** Percent-decode once; a broken percent sequence passes through untouched */
function decodePct(raw: string): string {
  try {
    return decodeURIComponent(raw)
  } catch {
    return raw
  }
}

/** Normalize separators to `/`; the rest of the path keeps its own case */
function normalize(raw: string): string {
  return decodePct(raw).replace(/\\/g, '/')
}

/**
 * Does this value look like a local absolute path (Windows drive letter, UNC share, or a
 * `file://` URL)? Protocol-relative web URLs (`//cdn.example.com/x.png`) and POSIX roots
 * are not treated as local here.
 */
export function isLocalPathLike(value: string | null | undefined): boolean {
  if (!value) return false
  const s = value.trim()
  if (!s) return false
  if (/^file:\/\//i.test(s)) return true
  if (DRIVE_RE.test(s)) return true
  if (s.startsWith('\\\\')) return true
  return false
}

/** Parse a `file://` URL into an absolute local path; null when it is not a local file */
function parseFileUrl(href: string): string | null {
  let u: URL
  try {
    u = new URL(href)
  } catch {
    return null
  }
  if (u.protocol !== 'file:') return null
  const pathname = decodePct(u.pathname)
  if (u.host) {
    // UNC form: `file://server/share/x` → `//server/share/x`
    const share = pathname.replace(/^\/+/, '')
    return share ? `//${u.host}/${share}` : null
  }
  let p = pathname
  // The pathname of `file:///C:/x` is `/C:/x`: drop the extra leading slash on drive roots
  if (/^\/[a-zA-Z]:\//.test(p)) p = p.slice(1)
  if (!DRIVE_RE.test(p)) return null
  return p
}

/**
 * Parse any accepted link shape back into an absolute local path:
 * - `unyra:file/<encoded>` / legacy `moji:file/<encoded>`
 * - `file:///C:/…`, `file://server/share/…`
 * - bare `C:/…`, `C:\…`, `\\server\share\…` (percent-encoded forms included)
 *
 * Returns null when the value is not a local path (web URL, anchor, relative path, …).
 */
export function localPathFromHref(href: string | null | undefined): string | null {
  if (!href) return null
  const h = href.trim()
  if (!h) return null

  for (const prefix of [LOCAL_FILE_SCHEME, LEGACY_FILE_SCHEME]) {
    if (h.toLowerCase().startsWith(prefix.toLowerCase() + '/')) {
      const rest = normalize(h.slice(prefix.length + 1))
      return isLocalPathLike(rest) ? rest : null
    }
  }
  if (/^file:\/\//i.test(h)) return parseFileUrl(h)
  if (isLocalPathLike(h)) return normalize(h)
  return null
}

/**
 * Build the in-app href for an absolute local path: `unyra:file/<encoded path>`.
 * Returns null when the input is not a local path (nothing to encode).
 */
export function localFileHref(path: string): string | null {
  const abs = localPathFromHref(path)
  if (!abs) return null
  return `${LOCAL_FILE_SCHEME}/${encodeURIComponent(abs)}`
}
