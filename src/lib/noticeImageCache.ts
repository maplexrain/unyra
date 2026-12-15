/**
 * Notice image cache system.
 *
 * Core purpose:
 * Images in notices are usually hosted on GitHub Pages or an external CDN (e.g.
 * https://maplexrain.github.io/unyra-notice/images/...); under domestic or unstable-network
 * conditions they easily hit timeouts, broken images, or long-load failures.
 *
 * Design:
 * 1. [Memory + disk two-level cache]:
 *    - A Map in memory holds loaded base64 data URLs for instant open;
 *    - Disk persists under the main process notice-image-cache/ (same source as global.yaml,
 *      still available after restart and offline);
 * 2. [Silent background preload]:
 *    - After fetching the notice list at startup, silently preload and locally cache all images
 *      in every notice;
 * 3. [Seamless substitution at render]:
 *    - Before NoticeDialog renders Markdown, replace hit remote image addresses directly with local
 *      data URLs;
 *    - If not cached yet, degrade-render at the original address while the main process fetchBinary
 *      (with anti-scraping and retries) fetches and persists; once obtained, a reactive bus refreshes
 *      seamlessly to the high-quality local cache.
 */
import { useEffect, useState } from 'react'
import { isElectron, native } from './native'
import type { RemoteNotice } from './notice'

/* ---------- Pure functions: extract and replace image addresses ---------- */

/** Judge whether an address is a remote HTTP/HTTPS URL */
export function isRemoteHttpUrl(url: string): boolean {
  if (typeof url !== 'string') return false
  return /^https?:\/\//i.test(url.trim())
}

/**
 * Extract all remote image addresses from Markdown text (deduped).
 * Covers the Markdown syntax `![alt](url)`, titled `![alt](url "title")`, and HTML `<img src="url">`.
 */
export function extractNoticeImageUrls(markdown: string): string[] {
  if (!markdown || typeof markdown !== 'string') return []
  const urls: string[] = []

  // 1. Markdown image syntax: ![alt](url "title")
  const mdImgRegex = /!\[[^\]]*\]\(([^)\s]+)(?:\s+["'][^"']*["'])?\)/g
  let match: RegExpExecArray | null
  while ((match = mdImgRegex.exec(markdown)) !== null) {
    const raw = match[1]?.trim()
    if (raw && isRemoteHttpUrl(raw)) {
      urls.push(raw)
    }
  }

  // 2. HTML <img> tag syntax
  const htmlImgRegex = /<img\b[^>]*?\bsrc=["']([^"']+)["'][^>]*>/gi
  while ((match = htmlImgRegex.exec(markdown)) !== null) {
    const raw = match[1]?.trim()
    if (raw && isRemoteHttpUrl(raw)) {
      urls.push(raw)
    }
  }

  return Array.from(new Set(urls))
}

/**
 * Replace cached remote image addresses in Markdown content with local data URLs.
 * Uncached addresses stay as-is, so normal display on first view or good network is unaffected.
 */
export function injectCachedNoticeImages(
  markdown: string,
  cacheMap: Map<string, string> | Record<string, string>,
): string {
  if (!markdown || typeof markdown !== 'string') return ''
  const getCache = (url: string): string | undefined => {
    if (cacheMap instanceof Map) return cacheMap.get(url)
    return cacheMap[url]
  }

  // 1. Replace image syntax in Markdown
  let res = markdown.replace(
    /!\[([^\]]*)\]\(([^)\s]+)(\s+["'][^"']*["'])?\)/g,
    (full, alt, rawUrl, title) => {
      const u = (rawUrl as string).trim()
      const cached = getCache(u)
      if (cached) {
        return `![${alt}](${cached}${title || ''})`
      }
      return full
    },
  )

  // 2. Replace HTML <img> src
  res = res.replace(
    /(<img\b[^>]*?\bsrc=["'])([^"']+)(["'][^>]*>)/gi,
    (full, prefix, rawUrl, suffix) => {
      const u = (rawUrl as string).trim()
      const cached = getCache(u)
      if (cached) {
        return `${prefix}${cached}${suffix}`
      }
      return full
    },
  )

  return res
}

/* ---------- Cache management and network fetch ---------- */

const memoryCache = new Map<string, string>()
const inflight = new Map<string, Promise<string | null>>()
type CacheListener = (url: string, dataUrl: string) => void
const listeners = new Set<CacheListener>()

export function subscribeNoticeImageCache(listener: CacheListener): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

function notifySubscribers(url: string, dataUrl: string): void {
  for (const fn of Array.from(listeners)) {
    try {
      fn(url, dataUrl)
    } catch {
      // Subscriber internal errors do not propagate
    }
  }
}

/** Memory cache operations for tests and debugging */
export function getNoticeImageMemCache(): Map<string, string> {
  return memoryCache
}
export function setNoticeImageMemCache(url: string, dataUrl: string): void {
  memoryCache.set(url.trim(), dataUrl)
  notifySubscribers(url.trim(), dataUrl)
}
export function clearNoticeImageMemCache(): void {
  memoryCache.clear()
}

/**
 * Get or fetch one notice image:
 * 1. Check memory cache first;
 * 2. Then check disk cache (native.notice.getCachedImage);
 * 3. Neither: start a fetch (main-process fetchBinary first, web fetch fallback); on success store
 *    to both memory and disk cache and notify listeners.
 */
export async function getOrFetchNoticeImage(rawUrl: string): Promise<string | null> {
  const url = rawUrl.trim()
  if (!isRemoteHttpUrl(url)) return null

  // 1. Memory hit
  const mem = memoryCache.get(url)
  if (mem) return mem

  // 2. Concurrency dedup (one URL runs the IO / network flow once only)
  const ongoing = inflight.get(url)
  if (ongoing) return ongoing

  const p = (async (): Promise<string | null> => {
    // 3. Check disk cache
    try {
      const diskCached = await native().notice?.getCachedImage?.(url)
      if (diskCached) {
        memoryCache.set(url, diskCached)
        notifySubscribers(url, diskCached)
        return diskCached
      }
    } catch {
      // Ignore disk read exceptions
    }

    // 4. Network fetch
    const dataUrl = await fetchImageDataUrl(url)
    if (dataUrl) {
      memoryCache.set(url, dataUrl)
      // Async disk write, non-blocking return
      void native()
        .notice?.cacheImage?.(url, dataUrl)
        .catch(() => {})
      notifySubscribers(url, dataUrl)
      return dataUrl
    }
    return null
  })().finally(() => {
    inflight.delete(url)
  })

  inflight.set(url, p)
  return p
}

/** Actually fetch the image and convert to a data URL */
async function fetchImageDataUrl(url: string): Promise<string | null> {
  // A. Electron main process channel (bypass CORS, with retries and User-Agent disguise)
  try {
    if (isElectron() && native().web?.fetchBinary) {
      const res = await native().web.fetchBinary(url)
      if (res.ok && res.dataUrl) {
        return res.dataUrl
      }
    }
  } catch {
    // Ignore and try degradation
  }

  // B. Web browser fetch fallback (or pure web mode)
  if (typeof fetch !== 'undefined') {
    try {
      const resp = await fetch(url)
      if (resp.ok) {
        const blob = await resp.blob()
        return await new Promise<string | null>((resolve) => {
          const reader = new FileReader()
          reader.onloadend = () => {
            resolve(typeof reader.result === 'string' ? reader.result : null)
          }
          reader.onerror = () => resolve(null)
          reader.readAsDataURL(blob)
        })
      }
    } catch {
      // Ignore network exceptions
    }
  }

  return null
}

/**
 * Batch-preload all images in several notices.
 * Called when the notice list refreshes or the app starts; caching completes silently in the background.
 */
export async function precacheNoticeImages(notices: RemoteNotice[]): Promise<void> {
  if (!Array.isArray(notices) || !notices.length) return
  const allUrls = new Set<string>()
  for (const n of notices) {
    if (!n.enabled || !n.content) continue
    for (const u of extractNoticeImageUrls(n.content)) {
      allUrls.add(u)
    }
  }

  if (!allUrls.size) return
  await Promise.allSettled(Array.from(allUrls).map((url) => getOrFetchNoticeImage(url)))
}

/* ---------- React hook: for NoticeDialog render subscription ---------- */

export function useNoticeContent(rawContent: string | null | undefined): {
  resolvedContent: string
  cachedMap: Map<string, string>
  loadingImages: boolean
} {
  const content = rawContent ?? ''
  const [, setTick] = useState(0)

  // Extract all image URLs in the current content
  const urls = extractNoticeImageUrls(content)

  useEffect(() => {
    if (!urls.length) return

    // Check for images not loaded yet; request them one by one in the background if any
    for (const u of urls) {
      if (!memoryCache.has(u)) {
        void getOrFetchNoticeImage(u)
      }
    }

    // Listen for cache-arrival events; if the arrived image belongs to current content, trigger re-render
    const unsub = subscribeNoticeImageCache((url) => {
      if (urls.includes(url)) {
        setTick((t) => t + 1)
      }
    })
    return unsub
  }, [content, urls.join('|')])

  // Build the current hit cache mapping
  const cachedMap = new Map<string, string>()
  let missing = false
  for (const u of urls) {
    const dataUrl = memoryCache.get(u)
    if (dataUrl) {
      cachedMap.set(u, dataUrl)
    } else {
      missing = true
    }
  }

  const resolvedContent = injectCachedNoticeImages(content, cachedMap)

  return {
    resolvedContent,
    cachedMap,
    loadingImages: urls.length > 0 && missing,
  }
}
