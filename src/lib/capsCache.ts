/**
 * Generic cache for capability results (memory + main-process disk KV, see
 * electron/capabilities/cache.ts).
 *
 * TTS / STT / OCR through DeepSeek are all pay-as-you-go capabilities — re-recognizing
 * the same PDF or resynthesizing the same passage spends the user's money. The cache
 * key is composed by the caller (capability + engine fingerprint + content fingerprint);
 * this file only does 'hash to sha256 → check memory → check disk → write back verbatim'.
 *
 * Key generation uses Web Crypto (renderer's crypto.subtle), falling back to pure JS dual
 * FNV on failure: both produce 64 hex digits (the main-process KV only accepts this
 * shape), differing only in hash quality — the fallback only appears in non-secure
 * contexts (LAN IP access to the WebUI); keys stay self-consistent within a session, and
 * switching algorithms across contexts only invalidates the old cache.
 */

import { native } from './native'

const memoryCache = new Map<string, unknown>()

/** Pure-JS fallback: two FNV-1a runs with different seeds, padded to 64 hex digits */
function fnvFallback(text: string): string {
  const mix = (seed: number): string => {
    let h = seed >>> 0
    for (let i = 0; i < text.length; i++) {
      h ^= text.charCodeAt(i)
      h = Math.imul(h, 0x01000193) >>> 0
    }
    return h.toString(16).padStart(8, '0')
  }
  const a = mix(0x811c9dc5)
  const b = mix(0xdeadbeef ^ text.length)
  return (a + b + a + b).slice(0, 64).padEnd(64, '0')
}

/** Cache key: stable sha256 (component order is the semantics; changing any component changes the result) */
export async function capsHashKey(...parts: Array<string | number>): Promise<string> {
  const text = parts.join('\u0000')
  try {
    if (typeof crypto !== 'undefined' && crypto.subtle) {
      const bytes = new TextEncoder().encode(text)
      const digest = await crypto.subtle.digest('SHA-256', bytes)
      return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('')
    }
  } catch {}
  return fnvFallback(text)
}

/** Read one cache entry: memory first, then main-process disk; a disk hit is backfilled into memory */
export async function capsCacheGet<T = unknown>(key: string): Promise<T | null> {
  if (memoryCache.has(key)) return memoryCache.get(key) as T
  try {
    const res = await native().caps.cacheGet(key)
    if (res.ok && res.value != null) {
      memoryCache.set(key, res.value)
      return res.value as T
    }
  } catch {}
  return null
}

/** Write one cache entry: store a copy in both memory and disk (a disk failure doesn't affect memory hits) */
export async function capsCacheSet(key: string, value: unknown): Promise<void> {
  memoryCache.set(key, value)
  try {
    await native().caps.cacheSet(key, value)
  } catch {}
}

/** Clear the memory layer (disk layer untouched — that's the core of 'don't pay twice') */
export function clearCapsMemoryCache(): void {
  memoryCache.clear()
}

/* ---------- Document-level cache epoch (used by right-click 'clear this document's cache') ---------- */

/**
 * Cache keys are irreversible sha256, so entries can't be enumerated and deleted on disk
 * by document. Clearing 'this PDF's cache' is done with an **epoch**: the key embeds the
 * document's epoch, and 'clear' is epoch+1 (all old entries go stale and become garbage
 * for the guardrail to sweep away), without touching the disk or changing the KV shape.
 */
function epochKey(docPath: string): string {
  return `moji:caps-epoch:${docPath.replace(/\\/g, '/').toLowerCase()}`
}

export function docOcrEpoch(docPath: string): number {
  try {
    return Number(localStorage.getItem(epochKey(docPath))) || 0
  } catch {
    return 0
  }
}

/** Bump the epoch by 1: this document's OCR cache is invalidated from now on (the next recognition really costs once) */
export function bumpDocOcrEpoch(docPath: string): void {
  try {
    localStorage.setItem(epochKey(docPath), String(docOcrEpoch(docPath) + 1))
  } catch {}
  memoryCache.clear()
}
