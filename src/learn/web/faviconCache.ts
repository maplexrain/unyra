/**
 * Site favicon cache for website delivery items.
 *
 * A website row (reference source, or a delivery file that opens as a web tab) shows the target
 * site's own icon when one can be found, and falls back to the default globe glyph otherwise.
 * Fetching goes through the main-process web bridge (`web.fetch` / `web.fetchBinary`) so arbitrary
 * public sites are reachable without CORS; the result is shrunk to a small data URL and cached in
 * memory + localStorage keyed by origin, so repeated messages / restarts do not refetch.
 *
 * Resolution order: known data URL (web node icon / history) → `/favicon.ico` → `<link rel="icon">`
 * candidates parsed from the page HTML. Missing icons are negatively cached briefly (24h) to avoid
 * hammering sites that simply have no icon.
 */
import type { NativeBridge } from '../../../shared/nativeBridge/types'
import type { NodeRecord } from '../v4/types'
import { liveLearnStore } from '../store/live'
import { loadWebHistory } from './webHistory'
import { shrinkIcon } from './webShot'

const STORAGE_KEY = 'moji:web:favicon-cache:v1'
const MAX_CACHE_ENTRIES = 120
const NEGATIVE_TTL_MS = 24 * 60 * 60 * 1000
const MAX_ICON_DATA_URL_CHARS = 256 * 1024
const RAW_ICON_KEEP_CHARS = 16 * 1024
const SHRINK_TIMEOUT_MS = 800

interface FaviconEntry {
  icon: string | null
  at: number
}

const memory = new Map<string, FaviconEntry>()
const inflight = new Map<string, Promise<string | null>>()
const listeners = new Set<() => void>()
let loaded = false

function notify(): void {
  for (const fn of [...listeners]) {
    try {
      fn()
    } catch {
      // Subscriber errors must not break the cache update path
    }
  }
}

export function isImageDataUrl(value: unknown): value is string {
  return typeof value === 'string' && /^data:image\//i.test(value)
}

/** Cache key: http(s) origin (scheme + host + port); invalid/non-web URLs get no cache entry */
export function faviconOriginOf(url: string): string | null {
  try {
    const u = new URL(url.trim())
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return null
    return u.origin
  } catch {
    return null
  }
}

function storage(): Storage | null {
  try {
    if (typeof localStorage !== 'undefined') return localStorage
  } catch {
    // ignore storage access errors
  }
  return null
}

function loadPersisted(): void {
  if (loaded) return
  loaded = true
  const raw = storage()?.getItem(STORAGE_KEY)
  if (!raw) return
  try {
    const parsed = JSON.parse(raw) as unknown
    if (!parsed || typeof parsed !== 'object') return
    const now = Date.now()
    for (const [origin, value] of Object.entries(parsed as Record<string, unknown>)) {
      if (typeof origin !== 'string' || !/^https?:\/\//i.test(origin)) continue
      if (!value || typeof value !== 'object') continue
      const v = value as { icon?: unknown; at?: unknown }
      const at = typeof v.at === 'number' && Number.isFinite(v.at) ? v.at : 0
      if (isImageDataUrl(v.icon)) {
        memory.set(origin, { icon: v.icon, at })
      } else if (v.icon === null && now - at < NEGATIVE_TTL_MS) {
        memory.set(origin, { icon: null, at })
      }
    }
  } catch {
    // Corrupt cache: start clean
  }
}

function savePersisted(): void {
  const s = storage()
  if (!s) return
  const entries = [...memory.entries()]
    .sort((a, b) => b[1].at - a[1].at)
    .slice(0, MAX_CACHE_ENTRIES)
  const payload: Record<string, FaviconEntry> = {}
  for (const [origin, entry] of entries) payload[origin] = entry
  try {
    s.setItem(STORAGE_KEY, JSON.stringify(payload))
  } catch {
    // Quota exceeded: retry with the newest half only
    try {
      const trimmed: Record<string, FaviconEntry> = {}
      for (const [origin, entry] of entries.slice(0, Math.ceil(MAX_CACHE_ENTRIES / 2))) trimmed[origin] = entry
      s.setItem(STORAGE_KEY, JSON.stringify(trimmed))
    } catch {
      // Storage unavailable or still full: keep the in-memory cache
    }
  }
}

/**
 * Synchronous read for rendering: a data URL on hit, null when known to have no icon, undefined
 * when not cached/loaded yet. Invalidates expired negative entries so the next ensure can retry.
 */
export function getCachedFavicon(url: string): string | null | undefined {
  const origin = faviconOriginOf(url)
  if (!origin) return null
  loadPersisted()
  const entry = memory.get(origin)
  if (!entry) return undefined
  if (entry.icon === null && Date.now() - entry.at >= NEGATIVE_TTL_MS) {
    memory.delete(origin)
    return undefined
  }
  return entry.icon
}

/** Seed the cache with an already available data URL (e.g. a web node's persisted icon) */
export function rememberFavicon(url: string, icon: string): void {
  if (!isImageDataUrl(icon) || icon.length > MAX_ICON_DATA_URL_CHARS) return
  const origin = faviconOriginOf(url)
  if (!origin) return
  loadPersisted()
  const existing = memory.get(origin)
  if (existing?.icon === icon) return
  memory.set(origin, { icon, at: Date.now() })
  savePersisted()
  notify()
}

export function subscribeFavicon(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

/** Test helper: drop both memory and persisted cache */
export function clearFaviconCache(): void {
  memory.clear()
  inflight.clear()
  loaded = true
  try {
    storage()?.removeItem(STORAGE_KEY)
  } catch {
    // ignore
  }
  notify()
}

function webBridge(): NativeBridge['web'] | null {
  if (typeof window === 'undefined') return null
  const bridge = window.unyraNative ?? window.mojiNative
  const web = bridge?.web
  if (!web) return null
  if (typeof web.fetch !== 'function' || typeof web.fetchBinary !== 'function') return null
  return web
}

function webNodeSeed(url: string): string | undefined {
  const store = liveLearnStore()
  if (!store) return undefined
  for (const node of Object.values(store.nodes)) {
    if (node.kind !== 'web') continue
    const web = (node as NodeRecord<'web'>).data
    if (web.url === url && isImageDataUrl(web.icon)) return web.icon
  }
  return undefined
}

function historyFaviconHint(url: string, origin: string): string | undefined {
  const entries = loadWebHistory()
  const exact = entries.find((e) => e.url === url && e.favicon)
  if (exact?.favicon) return exact.favicon
  return entries.find((e) => e.favicon && e.url.startsWith(origin + '/'))?.favicon
}

function attrOf(tag: string, name: string): string {
  const m = tag.match(new RegExp(`\\b${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, 'i'))
  return (m?.[1] ?? m?.[2] ?? m?.[3] ?? '').trim()
}

function maxSizeOf(sizes: string): number {
  let max = 0
  for (const m of sizes.matchAll(/(\d+)\s*x\s*(\d+)/gi)) {
    max = Math.max(max, Number(m[1]) || 0, Number(m[2]) || 0)
  }
  return max
}

/** Extract resolved icon URLs from page HTML, most useful first (sized icons → later icons → touch icons) */
export function faviconLinksFromHtml(html: string, baseUrl: string): string[] {
  if (!html) return []
  interface Candidate {
    href: string
    rel: string
    sizes: string
    order: number
  }
  const links: Candidate[] = []
  let order = 0
  for (const match of html.matchAll(/<link\b[^>]*>/gi)) {
    const tag = match[0]
    const rel = attrOf(tag, 'rel').toLowerCase()
    const href = attrOf(tag, 'href')
    if (!rel || !href) continue
    const tokens = rel.split(/\s+/).filter(Boolean)
    const isIcon = tokens.includes('icon')
    const isTouch = tokens.includes('apple-touch-icon') || tokens.includes('apple-touch-icon-precomposed')
    if (!isIcon && !isTouch) continue
    links.push({ href, rel, sizes: attrOf(tag, 'sizes'), order: order++ })
  }
  const resolved = (c: Candidate): string | null => {
    try {
      const u = new URL(c.href, baseUrl)
      return u.protocol === 'http:' || u.protocol === 'https:' ? u.href : null
    } catch {
      return null
    }
  }
  const icons = links.filter((c) => c.rel.split(/\s+/).includes('icon'))
  const sized = icons
    .filter((c) => maxSizeOf(c.sizes) > 0)
    .sort((a, b) => maxSizeOf(b.sizes) - maxSizeOf(a.sizes) || b.order - a.order)
  const unsized = icons.filter((c) => maxSizeOf(c.sizes) === 0).sort((a, b) => b.order - a.order)
  const touch = links
    .filter((c) => !c.rel.split(/\s+/).includes('icon'))
    .sort((a, b) => maxSizeOf(b.sizes) - maxSizeOf(a.sizes) || b.order - a.order)
  const out: string[] = []
  const seen = new Set<string>()
  for (const c of [...sized, ...unsized, ...touch]) {
    const href = resolved(c)
    if (!href || seen.has(href)) continue
    seen.add(href)
    out.push(href)
  }
  return out
}

async function shrinkWithinTimeout(dataUrl: string): Promise<string | undefined> {
  return new Promise((resolve) => {
    let settled = false
    const finish = (value: string | undefined) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      resolve(value)
    }
    const timer = setTimeout(() => finish(undefined), SHRINK_TIMEOUT_MS)
    void shrinkIcon(dataUrl)
      .then((value) => finish(value))
      .catch(() => finish(undefined))
  })
}

async function normalizeIcon(dataUrl: string): Promise<string | null> {
  if (!isImageDataUrl(dataUrl)) return null
  // Small icons are already cheap to cache; skip canvas decoding (also avoids blocking in test DOMs)
  if (dataUrl.length <= RAW_ICON_KEEP_CHARS) return dataUrl
  try {
    const small = await shrinkWithinTimeout(dataUrl)
    if (small) return small
  } catch {
    // Canvas unavailable or image decoding failed; keep the original data URL if it is small enough
  }
  return dataUrl.length <= MAX_ICON_DATA_URL_CHARS ? dataUrl : null
}

async function fetchIconData(iconUrl: string, bridge: NativeBridge['web']): Promise<string | null> {
  const raw = iconUrl.trim()
  if (!raw) return null
  if (isImageDataUrl(raw)) return normalizeIcon(raw)
  if (!/^https?:\/\//i.test(raw)) return null
  try {
    const res = await bridge.fetchBinary(raw)
    if (!res || !res.ok || !res.dataUrl) return null
    const mime = (res.mime || res.contentType || '').toLowerCase()
    if (!mime.startsWith('image/') && !isImageDataUrl(res.dataUrl)) return null
    return await normalizeIcon(res.dataUrl)
  } catch {
    return null
  }
}

async function loadSiteFavicon(url: string, origin: string, bridge: NativeBridge['web']): Promise<string | null> {
  const nodeSeed = webNodeSeed(url)
  if (nodeSeed) return normalizeIcon(nodeSeed)

  const hint = historyFaviconHint(url, origin)
  if (hint) {
    const fromHint = await fetchIconData(hint, bridge)
    if (fromHint) return fromHint
  }

  const fromIco = await fetchIconData(origin + '/favicon.ico', bridge)
  if (fromIco) return fromIco

  try {
    const page = await bridge.fetch(url)
    if (page && page.ok && page.text) {
      const candidates = faviconLinksFromHtml(page.text, page.finalUrl || url)
      for (const candidate of candidates.slice(0, 4)) {
        const icon = await fetchIconData(candidate, bridge)
        if (icon) return icon
      }
    }
  } catch {
    // Main-process page fetch failed: no declared icons to try
  }
  return null
}

/**
 * Get or fetch one site's favicon. Cached hits return synchronously via the returned resolved
 * promise; concurrent callers for the same origin share one in-flight request.
 */
export function ensureFavicon(url: string): Promise<string | null> {
  const origin = faviconOriginOf(url)
  if (!origin) return Promise.resolve(null)
  const cached = getCachedFavicon(url)
  if (cached !== undefined) return Promise.resolve(cached)

  const bridge = webBridge()
  if (!bridge) return Promise.resolve(null)

  const pending = inflight.get(origin)
  if (pending) return pending

  const task = (async (): Promise<string | null> => {
    const icon = await loadSiteFavicon(url.trim(), origin, bridge)
    loadPersisted()
    memory.set(origin, { icon, at: Date.now() })
    savePersisted()
    notify()
    return icon
  })()
    .catch(() => null)
    .finally(() => {
      inflight.delete(origin)
    })
  inflight.set(origin, task)
  return task
}