/**
 * Parts of the document-export path: the PDF request shape, save-dialog extension filters, paper and
 * footer, plus the step that injects a CSP for local pages in production (allowing llm-proxy on
 * file:// pages).
 */
import { session } from 'electron'
import { t } from '../i18n'
import { LOCAL_FILE_CSP } from '../csp'
import { isDev } from './startup'

/* ---------- Document export (parts of file:saveText and file:exportPdf) ---------- */

/** PDF export request (shape matches the two declarations in electron/preload.ts and src/lib/native.ts) */
export interface ExportPdfPayload {
  suggestedName?: string
  /** Full self-contained HTML with its own styles (see standaloneHtml in src/lib/exportDoc) */
  html: string
  pageSize?: string
  landscape?: boolean
  /** Footer shows "page n of m" */
  pageNumbers?: boolean
}

/**
 * Extension filters for the save dialog. Whatever the renderer provides is used, but **unrecognized
 * entries are dropped**: it is only a filter layer on the dialog (the user can still switch to
 * "All files"); there is no reason to push unvalidated strings straight into the system dialog's
 * parameters.
 */
export function saveFilters(raw: unknown): Electron.FileFilter[] | null {
  if (!Array.isArray(raw)) return null
  const out: Electron.FileFilter[] = []
  for (const item of raw) {
    const f = item as { name?: unknown; extensions?: unknown } | null
    const name = typeof f?.name === 'string' && f.name.trim() ? f.name.trim() : t('File')
    const extensions = Array.isArray(f?.extensions)
      ? f.extensions.map((x) => String(x).replace(/[^a-z0-9]/gi, '')).filter(Boolean)
      : []
    if (extensions.length) out.push({ name, extensions })
  }
  if (!out.length) return null
  out.push({ name: t('All files'), extensions: ['*'] })
  return out
}

/** Paper size: fall back to A4 when unrecognized — prefer a sane default over letting layout guess */
export const pdfPageSize = (raw: unknown): 'A4' | 'A3' | 'Letter' =>
  raw === 'A3' || raw === 'Letter' ? raw : 'A4'

/**
 * PDF footer. **Inline styles only**: headers and footers are rendered separately by the print
 * pipeline and cannot reach the exported document's stylesheet (none of its classes are available).
 * title / pageNumber / totalPages are placeholders provided by the print pipeline, replaced with the
 * document's title and real page numbers.
 *
 * A function, not a constant: the footer's "page n of m" goes through t(); a constant would freeze
 * the locale at import time. Fetch a fresh copy on each export, following the UI language.
 */
export function pdfFooter(): string {
  return (
    '<div style="width:100%;padding:0 14mm;font:9px system-ui,\'Microsoft YaHei\',sans-serif;' +
    'color:#9a9186;display:flex;justify-content:space-between;">' +
    '<span class="title"></span>' +
    '<span>' +
    t('Page <span class="pageNumber"></span> of <span class="totalPages"></span>') +
    '</span>' +
    '</div>'
  )
}

/**
 * In production, pages load from file:// and llm-proxy is a custom protocol: the CSP connect-src
 * must allow it, otherwise requests are blocked by CSP. Not added in dev mode
 * (http://127.0.0.1:port) to avoid interfering with Vite HMR.
 *
 * The policy itself lives in electron/csp.ts, which explains why 'unsafe-eval' and the blob: Worker
 * must be allowed (the sandbox runs model-written code through these two) and how tests pin it.
 */
export function installLocalFileCsp(): void {
  if (isDev) return
  session.defaultSession.webRequest.onHeadersReceived((details, callback) => {
    const headers = { ...(details.responseHeaders ?? {}) }
    // Inject only for local pages; do not touch any remote response
    if (details.url.startsWith('file://')) {
      headers['Content-Security-Policy'] = [LOCAL_FILE_CSP]
    }
    callback({ responseHeaders: headers })
  })
}
