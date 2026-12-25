/**
 * What this file owns: UI language (en / zh / user-defined language pack) and the copy
 * function t().
 *
 * The scheme is '**English source string as key**': the English written in source is the key.
 * Under the en locale t() returns it verbatim — zero lookup, zero dictionary, and the UI needs no
 * change; under zh it looks up the Chinese dictionary in src/i18n/zh, returning the source
 * verbatim on a miss. A custom language looks up a JSON dictionary the user placed under
 * locales/, falling back to the second language then the English source on a miss. 'Return
 * verbatim on miss' is deliberate: user data (node names, workflow registry names, AI-written
 * content) passes through t() at the display layer naturally, so 'UI copy' and 'data' do not need
 * to be distinguished in the type system, and the display layer can wrap any string in t()
 * without worry.
 *
 * English is the default language: Chinese is now one of the translated languages, not the
 * source. Nothing is guessed from the system locale — an English-first UI is the intended
 * behaviour for every user, and anyone who prefers Chinese picks it in settings.
 *
 * Interpolation uses numbered placeholders {0} {1} (e.g. the `Saved to {0}` key, args filled in
 * order), not named placeholders — call sites were converted from template strings, and
 * positional is the simplest and least error-prone option.
 */
import { zh } from './zh'
import {
  BUILTIN_LOCALES as BUILTIN_LOCALE_LIST,
  AI_LOCALE_PRESETS,
  aiLocalePresetOf,
  isBuiltinLocale,
} from './localePresets'
import {
  getAiTranslation,
  loadAiLocaleCacheFromDisk,
  isAiLocaleReady,
  ensureAiLocaleReady,
  getAiLocaleProgress,
  getActiveAiLocaleProgress,
  subscribeAiLocaleProgress,
  type AiLocaleProgress,
} from './aiLocale'
import {
  getCustomLocaleTranslations,
  getLoadedCustomLocales,
  subscribeCustomLocales,
  loadCustomLocalesFromDisk,
  createEmptyLocaleTemplate,
  openLocalesDir,
  type CustomLocaleData,
} from './customLocales'

/** UI language type: built-in 'en' | 'zh', AI-translated presets, or any custom extension language code */
export type Locale = 'en' | 'zh' | (string & {})

export const BUILTIN_LOCALES: readonly string[] = BUILTIN_LOCALE_LIST
export { AI_LOCALE_PRESETS, isBuiltinLocale }

export let LOCALES: string[] = ['en', 'zh', ...AI_LOCALE_PRESETS.map((p) => p.code)]

/** Name shown in the language picker: each language writes its own name in its own script; names are not translated across languages */
export let LOCALE_LABEL: Record<string, string> = {
  en: 'English',
  zh: '中文',
  ...Object.fromEntries(AI_LOCALE_PRESETS.map((p) => [p.code, p.name])),
}

function updateLocalesList(): void {
  const custom = getLoadedCustomLocales()
  const presetCodes = new Set(AI_LOCALE_PRESETS.map((p) => p.code))
  const customExtra = custom.map((c) => c.code).filter((code) => !presetCodes.has(code) && !BUILTIN_LOCALES.includes(code))
  LOCALES = ['en', 'zh', ...AI_LOCALE_PRESETS.map((p) => p.code), ...customExtra]
  const nextLabels: Record<string, string> = { en: 'English', zh: '中文' }
  for (const preset of AI_LOCALE_PRESETS) nextLabels[preset.code] = preset.name
  for (const c of custom) {
    nextLabels[c.code] = aiLocalePresetOf(c.code)?.name || c.name || c.code
  }
  LOCALE_LABEL = nextLabels
}

// Subscribe to custom-language changes
subscribeCustomLocales(() => {
  updateLocalesList()
  for (const fn of [...listeners]) {
    try {
      fn()
    } catch {
      // ignore
    }
  }
})

let current: Locale = 'en'
const listeners = new Set<() => void>()

/** Default UI language: English, unconditionally — Chinese is a translated language, not the source */
export function defaultLocale(): Locale {
  return 'en'
}

export function getLocale(): Locale {
  return current
}

export function subscribeLocale(fn: () => void): () => void {
  listeners.add(fn)
  return () => {
    listeners.delete(fn)
  }
}

/**
 * Main-process bridge (see electron/i18n): the menu and native dialogs cannot speak React's
 * language, so the renderer pushes language changes over (wired up via setLocaleBridge when
 * App mounts). If the bridge breaks, it breaks: switching language must not fail because the
 * main process did not answer.
 */
let bridge: ((l: Locale) => void) | null = null

export function setLocaleBridge(fn: ((l: Locale) => void) | null): void {
  bridge = fn
}

export function setLocale(l: Locale): void {
  if (l === current) return
  current = l
  if (typeof document !== 'undefined') {
    document.documentElement.lang = l === 'zh' ? 'zh-CN' : l
    // The window title is shell chrome, outside React's tree, so it is synced here rather than by
    // a component: otherwise a Chinese UI would keep the English title from index.html.
    document.title = t('Unyra · Exploratory learning')
  }
  try {
    bridge?.(l)
  } catch {
    // A broken bridge must not block the UI from switching language
  }
  for (const fn of [...listeners]) fn()
}

/**
 * Copy function: English source string as key.
 *
 * May only be called inside a function body / render body / event handler — module-level
 * constants are evaluated once at import time and never recomputed when the language switches
 * later, which would freeze in the old language. Keep English constants at module level in
 * English source and wrap t() at the use site instead.
 */
export function t(s: string, ...params: Array<string | number>): string {
  let raw = s
  if (current === 'en') {
    raw = s
  } else if (current === 'zh') {
    raw = zh[s] ?? s
  } else {
    const customDict = getCustomLocaleTranslations(current)
    const trans = customDict ? customDict[s] : undefined
    if (typeof trans === 'string' && trans.trim()) {
      raw = trans
    } else {
      // Non-built-in locales are pretranslated in full before switching; this only reads the
      // cache, keeping t() synchronous and side-effect-free.
      raw = getAiTranslation(current, s) ?? s
    }
  }

  if (params.length === 0) return raw
  return raw.replace(/\{(\d+)\}/g, (m, i: string) => {
    const v = params[Number(i)]
    return v === undefined ? m : String(v)
  })
}

/** Components use this to subscribe to the UI language (see useLocale.ts); re-exported from this module so integrators remember a single import point */
export { useLocale } from './useLocale'

export {
  loadCustomLocalesFromDisk,
  loadAiLocaleCacheFromDisk,
  isAiLocaleReady,
  ensureAiLocaleReady,
  getAiTranslation,
  getAiLocaleProgress,
  getActiveAiLocaleProgress,
  subscribeAiLocaleProgress,
  type AiLocaleProgress,
  createEmptyLocaleTemplate,
  openLocalesDir,
  getLoadedCustomLocales,
  type CustomLocaleData,
}