/**
 * PDF address convention: turn local paths and pdf.js resources into `moji-pdf://`
 * addresses.
 *
 * The matching handler on the main-process side is electron/pdf-protocol.ts, two
 * routes:
 * `doc/<encoded absolute path>` (application/pdf with Range support) and
 * `res/{cmaps|fonts|wasm|iccs}/<filename>` (bundled resources).
 *
 * Why strings are not hardcoded: routing, encoding, and 'relative-path completion' — if
 * any one is written wrong, the symptom is a blank page with a fetch failed in the
 * console; so they are centralized here and pinned by unit tests.
 */
import { userAbsPrefix } from '../lib/storage'

/** doc route prefix (trailing slash must not be omitted: encodeURIComponent result is appended directly) */
export const PDF_DOC_ROUTE = 'moji-pdf://doc/'
/** Bundled resource prefix (pdf.js appends the filename directly; trailing slash must not be omitted) */
export const PDF_CMAP_URL = 'moji-pdf://res/cmaps/'
export const PDF_FONT_URL = 'moji-pdf://res/fonts/'
export const PDF_WASM_URL = 'moji-pdf://res/wasm/'
export const PDF_ICC_URL = 'moji-pdf://res/iccs/'

/** Absolute path -> doc address. Backslashes in the path are unified to slashes, platform-independent and needing no further escaping */
export function pdfDocUrl(absPath: string): string {
  return PDF_DOC_ROUTE + encodeURIComponent(absPath.replace(/\\/g, '/'))
}

/** The four bundled pdf.js resource classes: CMap, standard fonts, JPX wasm, ICC color profile */
export function pdfResourceUrls(): {
  cMapUrl: string
  standardFontDataUrl: string
  wasmUrl: string
  iccUrl: string
} {
  return { cMapUrl: PDF_CMAP_URL, standardFontDataUrl: PDF_FONT_URL, wasmUrl: PDF_WASM_URL, iccUrl: PDF_ICC_URL }
}

/**
 * The `path` the renderer receives has two forms: a dragged-in external file (absolute
 * path) and a workspace document (relative to the user directory). Only an absolute
 * path can enter the protocol, so a relative path is completed with the
 * `{root}/users/{uid}` prefix; if it cannot be completed it falls back to null, and the
 * caller returns to the original byte read (`storage:readBinary`).
 */
export function absolutePdfPath(rawPath: string): string | null {
  const p = (rawPath || '').trim()
  if (!p) return null
  const slash = p.replace(/\\/g, '/')
  // Windows drive letter / UNC / POSIX absolute path: use as-is
  if (/^[a-zA-Z]:\//.test(slash) || slash.startsWith('//') || slash.startsWith('/')) return slash
  const prefix = userAbsPrefix()
  if (!prefix) return null
  return prefix.replace(/\\/g, '/').replace(/\/+$/, '') + '/' + slash.replace(/^\/+/, '')
}
