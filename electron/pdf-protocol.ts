/**
 * `moji-pdf://` read-only protocol: streaming read of PDF source plus pdf.js cmap / standard font
 * resources.
 *
 * Why it is needed (two independent reasons):
 * 1. **Loading**: previously PDFs went through `local:readMedia` back to a base64 dataUrl; a 100 MB
 *    scanned book went through "read file → base64 → atob byte-by-byte restore → copy another
 *    version for pdf.js", and the main process had a 200 MB cap. If pdf.js consumes a URL directly,
 *    it requests in Range segments: the first screen need not wait for the whole file, and memory no
 *    longer triples.
 * 2. **Font resources**: cMap and standard_fonts are **fetched by URL** inside the pdf.js worker,
 *    and fetching `file://` in a worker is always blocked by Chromium (see the comment at the top of
 *    learn/pdfRender). Without cmap, CJK PDFs with non-embedded fonts lose glyphs; without standard
 *    fonts, non-embedded Latin fonts degrade to substitutes. Both directories ship with the package;
 *    they only lacked a fetchable URL.
 *
 * Two routes:
 * - `moji-pdf://doc/<encodeURIComponent(absolute path)>` — `application/pdf`, Range supported;
 * - `moji-pdf://res/cmaps/<file name>` and `moji-pdf://res/fonts/<file name>` — packaged resources.
 *
 * Security boundary uses the same ruler as `local:readMedia`: doc accepts only an **absolute path +
 * .pdf suffix + real file**; res accepts only those two resource kinds under the pdfjs-dist
 * directory, with file names containing no path separators. Nothing else is reachable.
 */
import { app, protocol } from 'electron'
import path from 'node:path'
import { serveFileStream, streamNotFound as notFound } from './stream-file'

/** Packaged pdfjs-dist directory: the repo root in dev, the asar root after packaging (pdfjs-dist is a runtime dependency) */
function pdfjsRoot(): string {
  return path.join(app.getAppPath(), 'node_modules', 'pdfjs-dist')
}

/**
 * Resource directory allowlist: route name → real directory under pdfjs-dist.
 * Only the four kinds pdf.js actually fetches are opened: predefined CMaps, fallback for non-embedded
 * fonts, JPX decode wasm, ICC color profiles (without the latter two, pages with JPEG2000 images or
 * non-sRGB documents fail to render or render with wrong colors).
 */
const RES_DIRS: Record<string, string> = { cmaps: 'cmaps', fonts: 'standard_fonts', wasm: 'wasm', iccs: 'iccs' }

/** File-name allowlist: no path components allowed (`..`, separators, drive letters cannot get through) */
const SAFE_NAME = /^[A-Za-z0-9._-]+$/

/** wasm must be served as application/wasm; `WebAssembly.compileStreaming` checks the MIME type */
const RES_TYPES: Record<string, string> = { wasm: 'application/wasm', ttf: 'font/ttf', otf: 'font/otf' }

function resType(name: string): string {
  return RES_TYPES[name.split('.').pop()?.toLowerCase() ?? ''] ?? 'application/octet-stream'
}

/**
 * Streaming read with Range support (pdf.js does segmented loading: it fetches the cross-reference
 * table at the tail first, then pages on demand, so the first screen of a scanned book need not
 * wait for the whole file). The implementation is shared with `moji-media://` — see stream-file.ts.
 */
const serveFile = serveFileStream

/** `moji-pdf://doc/<encoded absolute path>`: absolute-path .pdf only */
async function serveDoc(url: URL, request: Request): Promise<Response> {
  let abs: string
  try {
    abs = decodeURIComponent(url.pathname.replace(/^\//, ''))
  } catch {
    return notFound()
  }
  if (!abs || !path.isAbsolute(abs) || path.extname(abs).toLowerCase() !== '.pdf') return notFound()
  return serveFile(abs, request.headers.get('range'), 'application/pdf')
}

/** `moji-pdf://res/{cmaps|fonts|wasm|iccs}/<file name>` */
async function serveRes(url: URL): Promise<Response> {
  let parts: string[]
  try {
    parts = url.pathname.split('/').filter(Boolean).map((p) => decodeURIComponent(p))
  } catch {
    return notFound()
  }
  const dir = parts.length === 2 ? RES_DIRS[parts[0]!] : undefined
  if (!dir || !SAFE_NAME.test(parts[1]!)) return notFound()
  const root = path.resolve(pdfjsRoot(), dir)
  const full = path.resolve(root, parts[1]!)
  if (full !== root && !full.startsWith(root + path.sep)) return notFound()
  return serveFile(full, null, resType(parts[1]!))
}

async function serve(request: Request): Promise<Response> {
  let url: URL
  try {
    url = new URL(request.url)
  } catch {
    return notFound()
  }
  if (url.hostname === 'doc') return serveDoc(url, request)
  if (url.hostname === 'res') return serveRes(url)
  return notFound()
}

export function registerPdfProtocol(): void {
  protocol.handle('moji-pdf', serve)
}
