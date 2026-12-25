/**
 * User-defined i18n language pack management:
 * lets the user place JSON files under the designated locales/ directory to extend languages.
 * Supports generating template JSON files with empty target-language strings, ready for the
 * user to fill in and put back.
 */

import { zh } from './zh'

export interface CustomLocaleData {
  code: string
  name: string
  translations: Record<string, string>
}

/** Relative path of the language pack within the storage directory */
export const LOCALES_DIR_REL = 'locales'

/** In-memory loaded custom language dictionaries: code -> CustomLocaleData */
const customLocalesMap = new Map<string, CustomLocaleData>()

/** Listener for custom-language changes */
const changeListeners = new Set<() => void>()

function getStorage() {
  if (typeof window !== 'undefined') {
    const w = window as unknown as {
      mojiNative?: {
        storage?: {
          mkdir(rel: string): Promise<{ ok: boolean; error?: string }>
          list(rel: string): Promise<{ ok: boolean; entries?: Array<{ name: string; dir: boolean }>; error?: string }>
          read(rel: string): Promise<{ ok: boolean; content?: string | null; error?: string }>
          write(rel: string, content: string): Promise<{ ok: boolean; error?: string }>
          reveal(rel: string): Promise<{ ok: boolean; error?: string }>
        }
      }
    }
    return w.mojiNative?.storage || null
  }
  return null
}

export function subscribeCustomLocales(fn: () => void): () => void {
  changeListeners.add(fn)
  return () => {
    changeListeners.delete(fn)
  }
}

function notifyCustomLocalesChanged(): void {
  for (const fn of changeListeners) {
    try {
      fn()
    } catch {
      // Ignore exceptions from an individual listener
    }
  }
}

/** Get the list of all loaded custom languages */
export function getLoadedCustomLocales(): CustomLocaleData[] {
  return Array.from(customLocalesMap.values())
}

/** Get the translation dictionary for the given language code */
export function getCustomLocaleTranslations(code: string): Record<string, string> | null {
  return customLocalesMap.get(code)?.translations || null
}

/**
 * Parse user-supplied JSON file content into a standard CustomLocaleData:
 * compatible with several common JSON shapes:
 * 1. Structured object: { "name": "日本語", "code": "ja", "translations": { ... } }
 * 2. Flat object: { "__name__": "日本語", "中文原文": "译文" }
 * 3. Language map package: { "ja": { "name": "日本語", "translations": { ... } } }
 * 4. Plain key-value pairs: { "中文原文": "译文" } (the language code is filled in from the file name)
 */
export function parseLocaleJson(content: string, fallbackCode: string): CustomLocaleData[] {
  try {
    const parsed = JSON.parse(content) as unknown
    if (!parsed || typeof parsed !== 'object') return []

    // Shape 3: the root object maps multiple language codes
    const firstVal = Object.values(parsed as Record<string, unknown>)[0]
    if (
      firstVal &&
      typeof firstVal === 'object' &&
      firstVal !== null &&
      'translations' in (firstVal as Record<string, unknown>)
    ) {
      const results: CustomLocaleData[] = []
      for (const [code, val] of Object.entries(parsed as Record<string, unknown>)) {
        if (typeof val === 'object' && val !== null) {
          const item = val as Record<string, unknown>
          const name = typeof item.name === 'string' && item.name.trim() ? item.name.trim() : code
          const translations =
            typeof item.translations === 'object' && item.translations !== null
              ? (item.translations as Record<string, string>)
              : {}
          results.push({ code, name, translations })
        }
      }
      return results
    }

    const obj = parsed as Record<string, unknown>

    // Shape 1: has a translations field
    if (typeof obj.translations === 'object' && obj.translations !== null) {
      const code = typeof obj.code === 'string' && obj.code.trim() ? obj.code.trim() : fallbackCode
      const name = typeof obj.name === 'string' && obj.name.trim() ? obj.name.trim() : code
      return [
        {
          code,
          name,
          translations: obj.translations as Record<string, string>,
        },
      ]
    }

    // Shape 2 or 4: flat key-value pairs
    const translations: Record<string, string> = {}
    let name = fallbackCode
    let code = fallbackCode

    for (const [k, v] of Object.entries(obj)) {
      if (k === '__name__' && typeof v === 'string') {
        name = v.trim()
      } else if (k === '__code__' && typeof v === 'string') {
        code = v.trim()
      } else if (typeof v === 'string') {
        translations[k] = v
      }
    }

    return [{ code, name, translations }]
  } catch {
    return []
  }
}

/**
 * Scan and load all language pack JSON files under the locales/ directory.
 */
export async function loadCustomLocalesFromDisk(): Promise<CustomLocaleData[]> {
  customLocalesMap.clear()

  const storage = getStorage()
  if (!storage) {
    // Fallback for pure web environments: try reading from localStorage
    try {
      const saved = typeof localStorage !== 'undefined' ? localStorage.getItem('__moji_custom_locales__') : null
      if (saved) {
        const list = JSON.parse(saved) as CustomLocaleData[]
        for (const item of list) {
          if (item?.code && item?.translations) {
            customLocalesMap.set(item.code, item)
          }
        }
      }
    } catch {
      // ignore
    }
    notifyCustomLocalesChanged()
    return getLoadedCustomLocales()
  }

  try {
    // Ensure the locales directory exists
    await storage.mkdir(LOCALES_DIR_REL).catch(() => {})

    const res = await storage.list(LOCALES_DIR_REL)
    if (!res.ok || !Array.isArray(res.entries)) {
      notifyCustomLocalesChanged()
      return []
    }

    for (const item of res.entries) {
      // Read only .json, excluding template.json
      if (!item.name.endsWith('.json') || item.name.toLowerCase() === 'template.json') {
        continue
      }
      const fileRel = `${LOCALES_DIR_REL}/${item.name}`
      const readRes = await storage.read(fileRel)
      if (!readRes.ok || !readRes.content) continue

      const baseName = item.name.replace(/\.json$/i, '')
      const locales = parseLocaleJson(readRes.content, baseName)
      for (const loc of locales) {
        if (loc.code && loc.code !== 'zh' && loc.code !== 'en') {
          customLocalesMap.set(loc.code, loc)
        }
      }
    }
  } catch {
    // Silent tolerance
  }

  notifyCustomLocalesChanged()
  return getLoadedCustomLocales()
}

/**
 * Generate a JSON template file containing all translatable English keys with empty
 * target-language translations.
 * @param targetCode the expected language code (e.g. 'ja', 'es'; default 'template')
 * @param targetName the expected language display name (e.g. '日本語')
 */
export async function createEmptyLocaleTemplate(
  targetCode = 'template',
  targetName = '目标语言名称（如：日本語）',
): Promise<{ ok: boolean; path?: string; error?: string }> {
  // Collect all translatable English source keys (sorted by letter for side-by-side reading)
  const allKeys = Object.keys(zh).sort((a, b) => a.localeCompare(b, 'en'))

  const emptyTranslations: Record<string, string> = {}
  for (const k of allKeys) {
    emptyTranslations[k] = ''
  }

  const templateObj = {
    code: targetCode,
    name: targetName,
    _comment:
      '请在 translations 中将英文键对应的空字符串替换为目标语言的译文，保存为 <语言代码>.json 并存放在 locales/ 目录下即可由应用自动识别',
    translations: emptyTranslations,
  }

  const jsonStr = JSON.stringify(templateObj, null, 2)
  const filename = `${targetCode || 'template'}.json`
  const fileRel = `${LOCALES_DIR_REL}/${filename}`

  const storage = getStorage()
  if (storage) {
    try {
      await storage.mkdir(LOCALES_DIR_REL).catch(() => {})
      const res = await storage.write(fileRel, jsonStr)
      if (!res.ok) {
        return { ok: false, error: res.error || '写入模板文件失败' }
      }
      // Try to locate the file in the system file manager
      await storage.reveal(fileRel).catch(() => {})
      return { ok: true, path: fileRel }
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) }
    }
  } else {
    // Trigger a download in the browser environment
    try {
      if (typeof document !== 'undefined' && typeof Blob !== 'undefined') {
        const blob = new Blob([jsonStr], { type: 'application/json' })
        const url = URL.createObjectURL(blob)
        const a = document.createElement('a')
        a.href = url
        a.download = filename
        a.click()
        URL.revokeObjectURL(url)
      }
      return { ok: true, path: filename }
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) }
    }
  }
}

/** Open the language pack directory */
export async function openLocalesDir(): Promise<void> {
  const storage = getStorage()
  if (storage) {
    await storage.mkdir(LOCALES_DIR_REL).catch(() => {})
    await storage.reveal(LOCALES_DIR_REL).catch(() => {})
  }
}
