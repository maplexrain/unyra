/**
 * What this file owns: **PDF page rasterization** — render a given page of a PDF into PNG bytes
 * for the pdf branch of api.see (after rendering it still goes through the image channel; the
 * content-layer contract is unchanged).
 *
 * Two implementation decisions:
 * 1. **pdf.js lazy loading**: the main bundle does not carry this ~1.5MB — the pdf branch of see
 *    is dynamically imported only on first call (pdf.js itself and the worker source each become
 *    a lazy chunk). The worker source is inlined via `?raw` and a blob URL is built on use (the
 *    same proven path as the sandbox worker: production loads over file://, and a direct
 *    `new Worker(file://…)` is rejected by Chromium; blob: is explicitly allowed in the CSP
 *    worker-src).
 * 2. **Font resources go via the moji-pdf:// protocol**: cmap and standard_fonts are fetched by
 *    URL in the worker, but worker fetch of `file://` is always blocked by Chromium — so they are
 *    served by the main process's read-only protocol (see electron/pdf-protocol.ts). With no cmap
 *    configured, CJK documents with non-embedded fonts miss glyphs.
 */

import { pdfResourceUrls } from './pdfSource'

/** Render target long edge: same cap as image normalization (MAX_EDGE in learn/images), done in one pass at render time */
const TARGET_EDGE = 1568

/**
 * Options always attached when opening the document: cmap, standard fonts, JPX wasm, ICC profile
 * all go via the moji-pdf:// protocol. Page preview (PdfDocView) and api.see rasterization share
 * this one, so the two sides' rules do not drift apart.
 */
export function pdfDocumentOptions(): {
  cMapUrl: string
  cMapPacked: boolean
  standardFontDataUrl: string
  wasmUrl: string
  iccUrl: string
} {
  return { cMapPacked: true, ...pdfResourceUrls() }
}

let loading: Promise<typeof import('pdfjs-dist')> | null = null

export function loadPdfjs(): Promise<typeof import('pdfjs-dist')> {
  loading ??= (async () => {
    const [{ default: workerSource }, mod] = await Promise.all([
      import('pdfjs-dist/build/pdf.worker.min.mjs?raw'),
      import('pdfjs-dist'),
    ])
    // Worker source is self-contained (no import statements), so a blob module worker can run it directly;
    // pdf.js itself handles failure fallback (fake worker, main-thread rendering); this only paves the smoothest path
    const url = URL.createObjectURL(new Blob([workerSource], { type: 'text/javascript' }))
    mod.GlobalWorkerOptions.workerSrc = url
    return mod
  })()
  return loading
}

export interface PdfPageImage {
  /** Page number (1-based) */
  page: number
  /** Rendered PNG bytes */
  bytes: Uint8Array
}

export type PdfRenderResult =
  | { ok: true; pages: PdfPageImage[]; total: number }
  | { ok: false; error: string }

/**
 * Render each given page of a PDF into one PNG.
 * data is transferred away by pdf.js (buffer detach), so a copy is made here first; the caller's
 * bytes are untouched.
 */
export async function renderPdfPages(
  data: Uint8Array,
  pages: number[],
): Promise<PdfRenderResult> {
  try {
    const pdfjs = await loadPdfjs()
    // In v6 destroy hangs on the loadingTask (closes the worker); the doc only has cleanup
    const task = pdfjs.getDocument({ data: data.slice(), ...pdfDocumentOptions() })
    const doc = await task.promise
    try {
      const out: PdfPageImage[] = []
      for (const n of pages) {
        if (n < 1 || n > doc.numPages) {
          return { ok: false, error: `Page ${n} does not exist: this PDF has ${doc.numPages} pages.` }
        }
        const page = await doc.getPage(n)
        const base = page.getViewport({ scale: 1 })
        // Long edge aligned to 1568 (same cap as image normalization); small pages zoom up to 2x max (vector rendering, a little sharper does no harm)
        const scale = Math.min(2, Math.max(1, TARGET_EDGE / Math.max(base.width, base.height)))
        const viewport = page.getViewport({ scale })
        const canvas = document.createElement('canvas')
        canvas.width = Math.max(1, Math.ceil(viewport.width))
        canvas.height = Math.max(1, Math.ceil(viewport.height))
        const ctx = canvas.getContext('2d')
        if (!ctx) return { ok: false, error: 'The current environment cannot render PDF pages (no 2D canvas available)' }
        // pdf.js renders blank areas transparent; PNG with alpha shows as a black background in some consumers — paint white first
        ctx.fillStyle = '#ffffff'
        ctx.fillRect(0, 0, canvas.width, canvas.height)
        await page.render({ canvas, viewport }).promise
        const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'))
        canvas.width = 0
        canvas.height = 0
        if (!blob) return { ok: false, error: `Page ${n} failed to render (the canvas could not produce an image)` }
        out.push({ page: n, bytes: new Uint8Array(await blob.arrayBuffer()) })
      }
      return { ok: true, pages: out, total: doc.numPages }
    } finally {
      doc.cleanup().catch(() => {})
      void task.destroy().catch(() => {})
    }
  } catch (err) {
    return {
      ok: false,
      error: 'PDF parsing failed: ' + (err instanceof Error ? err.message : String(err)) +
        ' (possibly a corrupted file, encrypted document, or the file is not actually a PDF)',
    }
  }
}
