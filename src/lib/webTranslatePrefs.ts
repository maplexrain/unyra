/**
 * Toggle for automatic whole-page translation in browser tabs.
 *
 * On by default, going through AI first; when AI fails (no key configured, network error,
 * etc.), the caller falls back to instant translation. This is just a UI preference, kept
 * in localStorage; manual translation stays available any time.
 */
import { useSyncExternalStore } from 'react'

export interface WebTranslatePrefs {
  auto: boolean
}

const STORAGE_KEY = 'moji.web-translate-auto.v1'
const DEFAULT: WebTranslatePrefs = { auto: true }
let cache: WebTranslatePrefs | null = null
const listeners = new Set<() => void>()

export function loadWebTranslatePrefs(): WebTranslatePrefs {
  if (cache) return cache
  try {
    if (typeof localStorage === 'undefined') return (cache = { ...DEFAULT })
    const raw = localStorage.getItem(STORAGE_KEY)
    const parsed: unknown = raw ? JSON.parse(raw) : null
    cache =
      parsed && typeof parsed === 'object' && typeof (parsed as { auto?: unknown }).auto === 'boolean'
        ? { auto: (parsed as { auto: boolean }).auto }
        : { ...DEFAULT }
  } catch {
    cache = { ...DEFAULT }
  }
  return cache
}

export function setWebTranslatePrefs(patch: Partial<WebTranslatePrefs>): WebTranslatePrefs {
  const next = { ...loadWebTranslatePrefs(), ...patch }
  cache = next
  try {
    if (typeof localStorage !== 'undefined') localStorage.setItem(STORAGE_KEY, JSON.stringify(next))
  } catch {
    // Remembering the preference isn't on the critical path
  }
  for (const listener of [...listeners]) listener()
  return next
}

export function subscribeWebTranslatePrefs(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

export function useWebTranslatePrefs(): WebTranslatePrefs {
  return useSyncExternalStore(subscribeWebTranslatePrefs, loadWebTranslatePrefs, loadWebTranslatePrefs)
}
