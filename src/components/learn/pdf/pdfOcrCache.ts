/**
 * PDF 的 OCR 缓存：合并、按路径暂存。
 *
 * 为什么单独一层：
 * - 一页识别完成就写回，多页并发时**不能拿各自那份旧快照互相覆盖**；
 * - 文件节点是最终归属，但还没建节点时也得有个暂存处，否则关一次页签就白识别；
 * - 清缓存后，旧的在途识别结果不能再把页面「复活」。
 */
import type { FileOcrCache, FileOcrPage } from '../../../learn/v4/model'

const LOCAL_KEY_PREFIX = 'moji:pdf-ocr:v1:'
/** 未绑定节点时的暂存上限：只留最近这么多页，避免把 localStorage 撑爆 */
const MAX_LOCAL_PAGES = 60

export function emptyOcrCache(): FileOcrCache {
  return { version: 1, pages: {} }
}

function pageTime(page: FileOcrPage | undefined): number {
  return page && typeof page.createdAt === 'number' && Number.isFinite(page.createdAt)
    ? page.createdAt
    : 0
}

/** 单页写入：以当前缓存为基底，只覆盖这一页 */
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
 * 合并两份缓存：同页以 `createdAt` 更新的为准。
 *
 * 只增不减——节点回流的快照可能比本地乐观写入旧，不能把本地刚识别出的页冲掉。
 * `ignoreBefore` 用于「清缓存」：早于清除时刻的页一律不再收回来。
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

/** 只留最近写入的若干页：key 按页号排，不必精确，够本地暂存用 */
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

/** 未绑定节点时的暂存：关页签 / 重启后还能把 OCR 结果接回来 */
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
    // 配额满 / 隐私模式：缓存失败不该打断阅读
  }
}

export function clearPdfOcrCache(path: string): void {
  if (typeof localStorage === 'undefined') return
  try {
    localStorage.removeItem(localKeyOf(path))
  } catch {
    // 忽略
  }
}
