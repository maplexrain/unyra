/**
 * OCR cache for PDFs: merged and staged by path.
 *
 * Why a separate layer:
 * - A page writes back as soon as recognized; with concurrent pages, their old snapshots must
 *   not overwrite each other;
 * - The file node is the final home, but there must be a staging place before the node exists,
 *   otherwise one tab close wastes the recognition;
 * - After clearing the cache, old in-flight recognition results must not bring a page back to
 *   life.
 */
import type { FileOcrCache, FileOcrPage } from '../../../learn/v4/model'

const LOCAL_KEY_PREFIX = 'moji:pdf-ocr:v1:'
/** Staging limit when not bound to a node: keep only the most recent pages, to avoid overflowing localStorage */
const MAX_LOCAL_PAGES = 60

export function emptyOcrCache(): FileOcrCache {
  return { version: 1, pages: {} }
}

function pageTime(page: FileOcrPage | undefined): number {
  return page && typeof page.createdAt === 'number' && Number.isFinite(page.createdAt)
    ? page.createdAt
    : 0
}

/** Single-page write: base on the current cache, overwrite only this page */
export function withOcrPage(
  base: FileOcrCache | undefined,
  pageNum: number,
  page: FileOcrPage,
): FileOcrCache {
  const current = base ?? emptyOcrCache()
  return {
    version: 1,
    pages: { ...current.pages, [String(pageNum)]: page },
  }
}

/**
 * Merge two caches: for the same page, the one with the newer `createdAt` wins.
 *
 * Only adds, never removes — a snapshot flowing back from the node may be older than the local
 * optimistic write, so it must not wipe locally recognized pages. `ignoreBefore` is used for
 * 'clear cache': pages earlier than the clear time are not taken back.
 */
export function mergeOcrCaches(
  base: FileOcrCache | undefined,
  incoming: FileOcrCache | undefined,
  opts?: { ignoreBefore?: number },
): FileOcrCache {
  const current = base ?? emptyOcrCache()
  if (!incoming) return current
  const ignoreBefore = opts?.ignoreBefore ?? 0
  let changed = false
  const pages = { ...current.pages }
  for (const [key, page] of Object.entries(incoming.pages)) {
    if (!page) continue
    if (ignoreBefore > 0 && pageTime(page) < ignoreBefore) continue
    const prev = pages[key]
    if (prev === page) continue
    if (!prev || pageTime(page) > pageTime(prev)) {
      pages[key] = page
      changed = true
    }
  }
  return changed ? { version: 1, pages } : current
}

/** Keep only the most recently written pages: keys sorted by page number, no precision required, enough for local staging */
function trimLocalCache(cache: FileOcrCache): FileOcrCache {
  const entries = Object.entries(cache.pages)
  if (entries.length <= MAX_LOCAL_PAGES) return cache
  entries.sort((a, b) => pageTime(a[1]) - pageTime(b[1]))
  return {
    version: 1,
    pages: Object.fromEntries(entries.slice(-MAX_LOCAL_PAGES)),
  }
}

const localKeyOf = (path: string): string => LOCAL_KEY_PREFIX + path.replace(/\\/g, '/')

/** Staging when not bound to a node: OCR results can be restored after tab close / restart */
export function loadPdfOcrCache(path: string): FileOcrCache | undefined {
  if (typeof localStorage === 'undefined') return undefined
  try {
    const raw = localStorage.getItem(localKeyOf(path))
    if (!raw) return undefined
    const parsed: unknown = JSON.parse(raw)
    if (!parsed || typeof parsed !== 'object') return undefined
    const pagesRaw = (parsed as { pages?: unknown }).pages
    if (!pagesRaw || typeof pagesRaw !== 'object') return undefined
    const pages: Record<string, FileOcrPage> = {}
    for (const [key, value] of Object.entries(pagesRaw as Record<string, unknown>)) {
      if (!value || typeof value !== 'object') continue
      const page = value as FileOcrPage
      if (!Array.isArray(page.lines)) continue
      if (!page.lines.length && !page.rawOcrText) continue
      pages[key] = page
    }
    return Object.keys(pages).length ? { version: 1, pages } : undefined
  } catch {
    return undefined
  }
}

export function savePdfOcrCache(path: string, cache: FileOcrCache): void {
  if (typeof localStorage === 'undefined') return
  try {
    const trimmed = trimLocalCache(cache)
    if (!Object.keys(trimmed.pages).length) {
      localStorage.removeItem(localKeyOf(path))
      return
    }
    localStorage.setItem(localKeyOf(path), JSON.stringify(trimmed))
  } catch {
    // Quota full / private mode: a cache failure must not interrupt reading
  }
}

export function clearPdfOcrCache(path: string): void {
  if (typeof localStorage === 'undefined') return
  try {
    localStorage.removeItem(localKeyOf(path))
  } catch {
    // Ignore
  }
}
