/**
 * AI-backed locale translations with full-locale pretranslation, persistent cache and
 * token-efficient batching.
 *
 * Only en/zh are built in. For any other selectable/custom locale:
 *   1. The complete required key set comes from the Chinese dictionary module (keys are the
 *      English source copy). Keys already covered by a manual custom language pack or by the
 *      persisted AI cache are skipped, so only genuinely missing keys are sent to the model.
 *   2. Missing keys are chunked into compact JSON arrays (source keys only, never source+target
 *      pairs) and translated with a small bounded concurrency. Every chunk asks for an
 *      index-aligned translations array only, keeping output tokens minimal.
 *   3. Thinking is disabled (reasoningEffort: 'none').
 *   4. A failed translation run is atomic: it never retries, discards temporary translations
 *      produced in that run, and leaves the active locale unchanged.
 *   5. The caller switches the UI locale only after the whole locale is ready, so t() never
 *      needs a second render pass to "swap in" translations.
 *
 * AI modules are imported dynamically inside the translation path to avoid the i18n <->
 * ai/client import cycle (ai/client uses t() for error messages).
 */
import { zh } from './zh'
import { getCustomLocaleTranslations } from './customLocales'
import { isBuiltinLocale, localePromptName } from './localePresets'

export type AiLocaleError = 'unconfigured' | 'request-failed'

export interface AiLocalePrepareResult {
  ok: boolean
  /** Set when ok is false */
  error?: AiLocaleError
  /** True when every required key was already covered without calling the model */
  cached?: boolean
  /** Number of keys translated during this run */
  translated?: number
}

export interface AiLocaleProgress {
  locale: string
  total: number
  done: number
  state: 'translating' | 'error'
  error?: AiLocaleError
}

const TRANSLATION_CONCURRENCY = 4
const MAX_CHUNK_KEYS = 200
const MAX_CHUNK_CHARS = 3000
const CACHE_DIR = 'locales/ai'
const BROWSER_CACHE_KEY = '__moji_ai_locale_cache__'

interface LocaleStorage {
  mkdir(rel: string): Promise<{ ok: boolean; error?: string }>
  list(rel: string): Promise<{ ok: boolean; entries?: Array<{ name: string; dir: boolean }>; error?: string }>
  read(rel: string): Promise<{ ok: boolean; content?: string | null; error?: string }>
  write(rel: string, content: string): Promise<{ ok: boolean; error?: string }>
}

function getStorage(): LocaleStorage | null {
  if (typeof window === 'undefined') return null
  const w = window as unknown as { mojiNative?: { storage?: LocaleStorage } }
  return w.mojiNative?.storage || null
}

/** Required keys: the Chinese dictionary module is the single source of translatable UI copy (its keys are the English source) */
const REQUIRED_LOCALE_KEYS: readonly string[] = Object.keys(zh).filter(
  (key) => key.trim().length > 0 && /\p{L}/u.test(key),
)

export function getRequiredLocaleKeys(): readonly string[] {
  return REQUIRED_LOCALE_KEYS
}

const cache = new Map<string, Record<string, string>>()
const saveChains = new Map<string, Promise<void>>()
const activeJobs = new Map<string, Promise<AiLocalePrepareResult>>()
/** Locales that failed in this session: never retried automatically or on repeated selection */
const failedLocales = new Map<string, AiLocaleError>()
const progressByLocale = new Map<string, AiLocaleProgress>()
const progressListeners = new Set<() => void>()

function notifyAiLocaleProgress(): void {
  for (const fn of [...progressListeners]) {
    try {
      fn()
    } catch {
      // A broken listener must not break translation progress reporting
    }
  }
}

export function subscribeAiLocaleProgress(fn: () => void): () => void {
  progressListeners.add(fn)
  return () => {
    progressListeners.delete(fn)
  }
}

export function getAiLocaleProgress(locale: string): AiLocaleProgress | undefined {
  return progressByLocale.get(locale)
}

export function getActiveAiLocaleProgress(): AiLocaleProgress[] {
  return [...progressByLocale.values()]
}

type AiModules = {
  chatCompleteWith: typeof import('../ai/client').chatCompleteWith
  globalProvider: typeof import('../ai/settings').globalProvider
  globalModel: typeof import('../ai/settings').globalModel
  isConfigured: typeof import('../ai/settings').isConfigured
  resolveProvider: typeof import('../ai/settings').resolveProvider
}
let aiModulesPromise: Promise<AiModules> | null = null

function loadAiModules(): Promise<AiModules> {
  if (!aiModulesPromise) {
    aiModulesPromise = Promise.all([import('../ai/client'), import('../ai/settings')]).then(
      ([client, settings]) => ({
        chatCompleteWith: client.chatCompleteWith,
        globalProvider: settings.globalProvider,
        globalModel: settings.globalModel,
        isConfigured: settings.isConfigured,
        resolveProvider: settings.resolveProvider,
      }),
    )
  }
  return aiModulesPromise
}

function cleanTranslationMap(value: unknown): Record<string, string> {
  const out: Record<string, string> = {}
  if (!value || typeof value !== 'object') return out
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    if (typeof k === 'string' && typeof v === 'string' && v.trim()) {
      out[k] = v
    }
  }
  return out
}

function getLocaleMap(locale: string): Record<string, string> {
  let map = cache.get(locale)
  if (!map) {
    map = {}
    cache.set(locale, map)
  }
  return map
}

/** Look up an AI-generated/cached translation for a non-built-in locale */
export function getAiTranslation(locale: string, key: string): string | undefined {
  const value = cache.get(locale)?.[key]
  return typeof value === 'string' && value.trim() ? value : undefined
}

function hasManualTranslation(locale: string, key: string): boolean {
  const trans = getCustomLocaleTranslations(locale)?.[key]
  return typeof trans === 'string' && trans.trim().length > 0
}

export function missingAiLocaleKeys(
  locale: string,
  keys: readonly string[] = REQUIRED_LOCALE_KEYS,
): string[] {
  if (isBuiltinLocale(locale)) return []
  return keys.filter((key) => !hasManualTranslation(locale, key) && !getAiTranslation(locale, key))
}

/** True when every required key is covered by manual translations or the AI cache */
export function isAiLocaleReady(
  locale: string,
  keys: readonly string[] = REQUIRED_LOCALE_KEYS,
): boolean {
  if (isBuiltinLocale(locale)) return true
  return missingAiLocaleKeys(locale, keys).length === 0
}

function readBrowserCache(): Record<string, unknown> {
  try {
    if (typeof localStorage === 'undefined') return {}
    const raw = localStorage.getItem(BROWSER_CACHE_KEY)
    if (!raw) return {}
    const parsed = JSON.parse(raw) as unknown
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : {}
  } catch {
    return {}
  }
}

function writeBrowserCache(): void {
  try {
    if (typeof localStorage === 'undefined') return
    const payload: Record<string, Record<string, string>> = {}
    for (const [locale, map] of cache) payload[locale] = { ...map }
    localStorage.setItem(BROWSER_CACHE_KEY, JSON.stringify(payload))
  } catch {
    // Quota or privacy mode: memory cache still works for this session
  }
}

/** Load persisted AI translation caches (called once at startup next to custom locale loading) */
export async function loadAiLocaleCacheFromDisk(): Promise<void> {
  const storage = getStorage()
  if (!storage) {
    const browser = readBrowserCache()
    for (const [locale, value] of Object.entries(browser)) {
      if (isBuiltinLocale(locale)) continue
      Object.assign(getLocaleMap(locale), cleanTranslationMap(value))
    }
    return
  }

  try {
    const res = await storage.list(CACHE_DIR)
    if (!res.ok || !Array.isArray(res.entries)) return
    for (const entry of res.entries) {
      if (!entry.name.endsWith('.json')) continue
      const read = await storage.read(`${CACHE_DIR}/${entry.name}`)
      if (!read.ok || !read.content) continue
      try {
        const parsed = JSON.parse(read.content) as {
          code?: unknown
          translations?: unknown
        }
        const code = typeof parsed.code === 'string' ? parsed.code.trim() : entry.name.replace(/\.json$/i, '')
        if (!code || isBuiltinLocale(code)) continue
        Object.assign(getLocaleMap(code), cleanTranslationMap(parsed.translations))
      } catch {
        // Skip a corrupt cache file; future translations regenerate it
      }
    }
  } catch {
    // Cache unreadable: fall back to live AI translation on next selection
  }
}

function writeLocaleCache(locale: string): Promise<void> {
  const storage = getStorage()
  if (!storage) {
    writeBrowserCache()
    return Promise.resolve()
  }
  const snapshot = { ...getLocaleMap(locale) }
  return (async () => {
    try {
      await storage.mkdir(CACHE_DIR).catch(() => {})
      await storage.write(
        `${CACHE_DIR}/${locale}.json`,
        JSON.stringify({ version: 2, code: locale, translations: snapshot }, null, 2),
      )
    } catch {
      // Persist failure does not invalidate the in-memory cache for this session
    }
  })()
}

/** Serialize writes per locale so overlapping jobs never overwrite newer results */
function persistLocale(locale: string): Promise<void> {
  const previous = saveChains.get(locale) ?? Promise.resolve()
  const next = previous.then(() => writeLocaleCache(locale)).catch(() => {})
  saveChains.set(locale, next)
  return next
}

function chunkKeys(keys: readonly string[]): string[][] {
  const chunks: string[][] = []
  let current: string[] = []
  let chars = 0
  for (const key of keys) {
    const len = key.length
    if (current.length > 0 && (current.length >= MAX_CHUNK_KEYS || chars + len > MAX_CHUNK_CHARS)) {
      chunks.push(current)
      current = []
      chars = 0
    }
    current.push(key)
    chars += len
  }
  if (current.length > 0) chunks.push(current)
  return chunks
}

function parseTranslations(raw: string, expected: number): string[] | null {
  let text = raw.replace(/<think>[\s\S]*?<\/think>/gi, '').trim()
  text = text.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '').trim()
  const tryParse = (candidate: string): unknown => {
    try {
      return JSON.parse(candidate)
    } catch {
      return null
    }
  }
  let parsed = tryParse(text)
  if (parsed === null) {
    const start = text.indexOf('{')
    const end = text.lastIndexOf('}')
    if (start >= 0 && end > start) parsed = tryParse(text.slice(start, end + 1))
  }
  if (parsed === null) {
    const start = text.indexOf('[')
    const end = text.lastIndexOf(']')
    if (start >= 0 && end > start) parsed = tryParse(text.slice(start, end + 1))
  }
  if (parsed === null) return null

  const arr = Array.isArray(parsed)
    ? parsed
    : parsed && typeof parsed === 'object' && Array.isArray((parsed as { translations?: unknown }).translations)
      ? (parsed as { translations: unknown[] }).translations
      : null
  if (!arr || arr.length === 0) return null
  return arr.slice(0, expected).map((item) => (typeof item === 'string' ? item : ''))
}

async function translateChunk(
  ai: AiModules,
  provider: ReturnType<AiModules['resolveProvider']>,
  model: string,
  locale: string,
  keys: readonly string[],
): Promise<string[] | null> {
  const prompt = [
    `Translate the following JSON array of UI strings from English to ${localePromptName(locale)}.`,
    `Return ONLY valid JSON {"translations":[...]} with exactly ${keys.length} strings in the same order.`,
    'Answer directly without reasoning or explanations; do not spend output on analysis.',
    'Keep placeholders like {0}/{1}, newlines, leading/trailing whitespace, code identifiers, URLs, product names and proper nouns. Leave strings that should not be translated unchanged.',
    JSON.stringify(keys),
  ].join('\n')

  const raw = await ai.chatCompleteWith(provider, model, {
    messages: [{ role: 'user', content: prompt }],
    temperature: 0.1,
    maxTokens: 32768,
    reasoningEffort: 'none',
    purpose: 'translate',
  })
  return parseTranslations(raw, keys.length)
}

async function translateMissingLocale(
  locale: string,
  keys: readonly string[],
): Promise<AiLocalePrepareResult> {
  const missing = missingAiLocaleKeys(locale, keys)
  if (missing.length === 0) return { ok: true, cached: true, translated: 0 }

  let ai: AiModules
  let provider: ReturnType<AiModules['resolveProvider']>
  let model: string
  try {
    ai = await loadAiModules()
    const providerConfig = ai.globalProvider()
    if (!providerConfig || !ai.isConfigured(providerConfig)) {
      return { ok: false, error: 'unconfigured' }
    }
    model = ai.globalModel()
    if (!model) return { ok: false, error: 'unconfigured' }
    provider = ai.resolveProvider()
  } catch {
    return { ok: false, error: 'unconfigured' }
  }

  const chunks = chunkKeys(missing)
  const addedKeys: string[] = []
  let cursor = 0
  let done = 0
  let failed = false
  const progress: AiLocaleProgress = {
    locale,
    total: missing.length,
    done: 0,
    state: 'translating',
  }
  progressByLocale.set(locale, progress)
  notifyAiLocaleProgress()

  const worker = async (): Promise<void> => {
    while (!failed) {
      const index = cursor++
      if (index >= chunks.length) return
      const chunk = chunks[index]
      let results: string[] | null = null
      try {
        results = await translateChunk(ai, provider, model, locale, chunk)
      } catch {
        results = null
      }
      if (
        !results ||
        chunk.some((_, i) => typeof results![i] !== 'string' || !results![i].trim())
      ) {
        failed = true
        return
      }
      const map = getLocaleMap(locale)
      for (let i = 0; i < chunk.length; i++) {
        if (map[chunk[i]] === undefined) addedKeys.push(chunk[i])
        map[chunk[i]] = results[i].trim()
      }
      done += chunk.length
      progress.done = Math.min(done, progress.total)
      notifyAiLocaleProgress()
    }
  }

  const workers = Math.min(TRANSLATION_CONCURRENCY, chunks.length)
  await Promise.all(Array.from({ length: workers }, () => worker()))

  if (failed || missingAiLocaleKeys(locale, keys).length > 0) {
    // Atomic failure: roll back keys added during this run and don't persist anything
    const map = getLocaleMap(locale)
    for (const key of addedKeys) delete map[key]
    failedLocales.set(locale, 'request-failed')
    progress.state = 'error'
    progress.error = 'request-failed'
    notifyAiLocaleProgress()
    return { ok: false, error: 'request-failed' }
  }
  await persistLocale(locale)
  progressByLocale.delete(locale)
  notifyAiLocaleProgress()
  return { ok: true, translated: addedKeys.length }
}

/**
 * Ensure every required key for a locale exists (translating missing keys in parallel batches).
 * Concurrent calls for the same locale share one in-flight job. Never mutates the active locale.
 * Once a locale fails in this session it is not retried.
 */
export function ensureAiLocaleReady(
  locale: string,
  keys: readonly string[] = REQUIRED_LOCALE_KEYS,
): Promise<AiLocalePrepareResult> {
  if (isBuiltinLocale(locale)) return Promise.resolve({ ok: true, cached: true, translated: 0 })
  const failed = failedLocales.get(locale)
  if (failed) return Promise.resolve({ ok: false, error: failed })
  const existing = activeJobs.get(locale)
  if (existing) return existing
  const job = translateMissingLocale(locale, keys).finally(() => {
    activeJobs.delete(locale)
  })
  activeJobs.set(locale, job)
  return job
}