/**
 * Persistent cache manager for web bilingual / word translation: indexed by text hash + engine +
 * target language. Repeatedly opening the same page or translating a second time hits the cache
 * directly, avoiding repeated network and AI token cost.
 */

const STORAGE_KEY = 'unyra:web:translation_cache'
const MAX_CACHE_ENTRIES = 5000

export function fnv1a(str: string): string {
  let hash = 2166136261
  for (let i = 0; i < str.length; i++) {
    hash ^= str.charCodeAt(i)
    hash = Math.imul(hash, 16777619)
  }
  return (hash >>> 0).toString(16)
}

export type TranslationEngine = 'fast' | 'ai'

export function cacheKeyOf(text: string, engine: TranslationEngine, targetLang = 'zh-CN'): string {
  return `${engine}:${targetLang}:${fnv1a(text.trim())}`
}

let memCache: Map<string, string> | null = null
let dirty = false
let saveTimer: ReturnType<typeof setTimeout> | null = null

function getStorage(): Storage | null {
  try {
    if (typeof localStorage !== 'undefined') return localStorage
  } catch {
    // Ignored in unit tests or no-host environments
  }
  return null
}

function initMemCache(): Map<string, string> {
  if (memCache) return memCache
  memCache = new Map<string, string>()
  try {
    const s = getStorage()
    if (s) {
      const raw = s.getItem(STORAGE_KEY)
      if (raw) {
        const parsed = JSON.parse(raw) as Record<string, string>
        if (parsed && typeof parsed === 'object') {
          for (const [k, v] of Object.entries(parsed)) {
            if (typeof v === 'string') memCache.set(k, v)
          }
        }
      }
    }
  } catch {
    // Ignore format parse errors
  }
  return memCache
}

function scheduleSave(): void {
  if (saveTimer !== null) return
  saveTimer = setTimeout(() => {
    saveTimer = null
    if (!dirty || !memCache) return
    dirty = false
    try {
      const s = getStorage()
      if (!s) return
      // Stay under the cap (FIFO truncation)
      const entries = Array.from(memCache.entries())
      const trimmed = entries.slice(Math.max(0, entries.length - MAX_CACHE_ENTRIES))
      const obj = Object.fromEntries(trimmed)
      s.setItem(STORAGE_KEY, JSON.stringify(obj))
    } catch {
      // Ignore storage quota exceptions
    }
  }, 500)
}

/** Look up a cached translation; returns null if absent */
export function getCachedTranslation(text: string, engine: TranslationEngine, targetLang = 'zh-CN'): string | null {
  const clean = text.trim()
  if (!clean) return ''
  const cache = initMemCache()
  const key = cacheKeyOf(clean, engine, targetLang)
  return cache.get(key) ?? null
}

/** Write one translation into the cache */
export function setCachedTranslation(
  text: string,
  engine: TranslationEngine,
  translation: string,
  targetLang = 'zh-CN',
): void {
  const clean = text.trim()
  const cleanTrans = translation.trim()
  if (!clean || !cleanTrans) return
  const cache = initMemCache()
  const key = cacheKeyOf(clean, engine, targetLang)
  cache.set(key, cleanTrans)
  dirty = true
  scheduleSave()
}

/** Clear all translation cache */
export function clearTranslationCache(): void {
  const cache = initMemCache()
  cache.clear()
  dirty = false
  try {
    const s = getStorage()
    s?.removeItem(STORAGE_KEY)
  } catch {
    // ignore
  }
}

/** Get the current number of cached entries */
export function getTranslationCacheCount(): number {
  const cache = initMemCache()
  return cache.size
}
