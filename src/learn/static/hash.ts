/** This file owns: content fingerprint — SHA-256 preferred (crypto.subtle), FNV-1a fallback; same content stored once relies on it. */

import type { LearnStore } from '../types'
import { resourcesOf } from './ops'
import type { StaticResource } from './types'

/* ---------- Content fingerprint ---------- */

const toHex = (bytes: Uint8Array): string =>
  [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('')

/**
 * Compute the fingerprint of some content.
 *
 * SHA-256 preferred (crypto.subtle): built into the browser, fast and stable. When
 * unavailable (non-secure context, old env) fall back to FNV-1a — dedup only requires
 * "same bytes give the same value"; 32 bits is enough for "one collision among a few
 * hundred resources", and it is fully synchronous, depending on no API.
 */
export async function hashBytes(data: Uint8Array): Promise<string> {
  const subtle = globalThis.crypto?.subtle
  if (subtle) {
    try {
      // slice() copies onto a fresh ArrayBuffer: subtle expects a BufferSource,
      // and the passed-in view may sit on a SharedArrayBuffer (not allowed by type, and unnecessary at runtime)
      const digest = await subtle.digest('SHA-256', data.slice().buffer)
      return toHex(new Uint8Array(digest))
    } catch {
      // Fall through to the fallback below
    }
  }
  let h = 0x811c9dc5
  for (const b of data) {
    h ^= b
    h = Math.imul(h, 0x01000193) >>> 0
  }
  return 'fnv1a-' + h.toString(16).padStart(8, '0')
}

export const hashOfText = (text: string): Promise<string> => hashBytes(new TextEncoder().encode(text))

/** Show only the first 12 fingerprint chars in the list: enough to tell "these two match", without taking space */
export const shortHash = (hash: string): string => (hash ? hash.slice(0, 12) : '')

/** Is there already a resource with the same content in the target? Return it if so (the only dedup entry) */
export function findByHash(store: LearnStore, goalId: string, hash: string): StaticResource | null {
  if (!hash) return null
  return resourcesOf(store, goalId).find((r) => r.hash && r.hash === hash) ?? null
}
