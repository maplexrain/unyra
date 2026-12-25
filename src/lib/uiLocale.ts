/**
 * UI language (global setting): the renderer-side entry point.
 *
 * The saved choice persists in appdata's global.yaml, same pattern as close behavior (see
 * electron/storage/settings); nothing is inferred from the system locale — the UI is English
 * by default and anyone who prefers Chinese (or another language) picks it in settings. The
 * renderer's i18n module owns the language state: each change is pushed to the main process
 * through the bridge mounted by App (setUiLocale), which swaps its own t(), rebuilds the menu,
 * and writes global.yaml; this file only reads the saved setting once at startup and exposes
 * the language switching / AI pretranslation entry points.
 */
import {
  setLocale,
  defaultLocale,
  getLocale,
  loadCustomLocalesFromDisk,
  loadAiLocaleCacheFromDisk,
  isAiLocaleReady,
  ensureAiLocaleReady,
  isBuiltinLocale,
  type Locale,
} from '../i18n'
import type { AiLocaleError } from '../i18n/aiLocale'

export type { Locale }

export type ChangeUiLocaleResult =
  | { ok: true }
  | { ok: false; error: AiLocaleError }

/** Saved non-built-in language waiting for its full AI locale before the UI swaps */
let pendingRestore: Locale | null = null
/** Incremented whenever the user requests a language; stale background restores must not override it */
let localeRequestToken = 0

/** At startup, load external custom locale packs, AI caches, and apply the global language config once */
export async function loadUiLocale(): Promise<void> {
  localeRequestToken++
  pendingRestore = null
  // First load the custom locales under locales/
  try {
    await loadCustomLocalesFromDisk()
  } catch {
    // ignore
  }

  // Load persisted AI translations for non-built-in languages before the first render
  try {
    await loadAiLocaleCacheFromDisk()
  } catch {
    // ignore
  }

  try {
    const api = (window as unknown as { mojiNative?: { getUiLocale?: () => Promise<string> } }).mojiNative
    const l = await api?.getUiLocale?.()
    if (typeof l === 'string' && l.trim()) {
      const saved = l.trim()
      if (isBuiltinLocale(saved) || isAiLocaleReady(saved)) {
        setLocale(saved)
        pendingRestore = null
        return
      }
      // Saved AI language has no complete cache yet: stay on the built-in default (English)
      // until the full translation is ready, then swap once (resumePendingAiLocale runs after
      // user settings load).
      setLocale(defaultLocale())
      pendingRestore = saved
      return
    }
  } catch {
    // If unreadable, fall back to the default language: this isn't an error worth interrupting
    // startup for
  }
  setLocale(defaultLocale())
}

/**
 * After user/AI settings are hydrated, finish pretranslating a saved AI language in the
 * background. The locale swaps only when the complete dictionary is ready.
 */
export async function resumePendingAiLocale(): Promise<void> {
  const target = pendingRestore
  pendingRestore = null
  if (!target || isBuiltinLocale(target) || isAiLocaleReady(target)) {
    if (target && isAiLocaleReady(target)) setLocale(target)
    return
  }
  const token = localeRequestToken
  const result = await ensureAiLocaleReady(target)
  if (!result.ok) return
  // If the user picked another language while preparing, don't override their choice
  if (token !== localeRequestToken) return
  if (getLocale() !== target) setLocale(target)
}

/**
 * Switch UI language.
 *
 * Built-in languages and AI languages with a complete cache swap synchronously. A non-built-in
 * language without a complete cache is translated in full first (batched, thinking disabled),
 * persisted, and only then applied — the UI never renders a half-translated locale.
 */
export async function changeUiLocale(l: Locale): Promise<ChangeUiLocaleResult> {
  const token = ++localeRequestToken
  pendingRestore = null
  if (isBuiltinLocale(l) || isAiLocaleReady(l)) {
    setLocale(l)
    return { ok: true }
  }
  const result = await ensureAiLocaleReady(l)
  if (!result.ok) return { ok: false, error: result.error ?? 'request-failed' }
  // Translation runs in the background: if the user chose another language meanwhile, don't override it
  if (token !== localeRequestToken) return { ok: true }
  setLocale(l)
  return { ok: true }
}