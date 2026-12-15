/**
 * Translation helpers shared by the main process and the renderer: language detection, MyMemory
 * normalization and error detection.
 */

/**
 * Heuristic source-language detection:
 * public translation APIs such as MyMemory do not accept 'auto' as a source-language code and require
 * an explicit RFC 3066 or 2-letter ISO code. Lightweight regex feature matching for the common
 * language families (Chinese, Japanese, Korean, Russian, the European languages, English).
 */
export function detectSourceLanguage(text: string, targetLang = 'zh-CN'): string {
  const clean = (text || '').trim()
  if (!clean) return 'en'

  // Japanese hiragana / katakana
  if (/[\u3040-\u30ff]/.test(clean)) return 'ja'
  // Korean hangul syllables / jamo
  if (/[\uac00-\ud7af]|[\u1100-\u11ff]/.test(clean)) return 'ko'
  // Russian Cyrillic
  if (/[\u0400-\u04ff]/.test(clean)) return 'ru'
  // Chinese characters: report Chinese only when the target language is not Chinese
  if (/[\u4e00-\u9fa5]/.test(clean)) {
    if (!targetLang.toLowerCase().startsWith('zh')) {
      return 'zh-CN'
    }
  }
  // common German / French / Spanish accents and special characters
  if (/[äöüßÄÖÜ]/.test(clean)) return 'de'
  if (/[éèêëàâùûçÉÈÊËÀÂÙÛÇ]/.test(clean)) return 'fr'
  if (/[áéíóúñ¿¡ÁÉÍÓÚÑ]/.test(clean)) return 'es'

  // English by default
  return 'en'
}

/**
 * Normalize an arbitrary locale code into the 2-letter ISO or RFC 3066 code MyMemory accepts strictly
 */
export function normalizeLangForMyMemory(lang: string): string {
  const clean = (lang || '').trim()
  const lower = clean.toLowerCase()
  if (lower === 'zh' || lower === 'zh-cn' || lower === 'zh-hans') return 'zh-CN'
  if (lower === 'zh-tw' || lower === 'zh-hant' || lower === 'zh-hk') return 'zh-TW'
  const primary = clean.split('-')[0].toLowerCase()
  return primary || 'en'
}

/**
 * Check whether MyMemory's translation is really an error message or quota warning.
 * When parameters are invalid or the quota is exceeded, MyMemory often returns a plain English
 * warning string in responseData.translatedText with HTTP 200/403.
 */
export function isMyMemoryError(text: string, status?: number | string): boolean {
  if (!text) return true
  if (status !== undefined && status !== null) {
    const code = Number(status)
    if (Number.isFinite(code) && code !== 200) return true
  }
  const upper = text.toUpperCase()
  return (
    upper.includes('INVALID SOURCE LANGUAGE') ||
    upper.includes('IS AN INVALID') ||
    upper.includes('MYMEMORY WARNING') ||
    upper.includes('NO QUERY SPECIFIED') ||
    upper.includes('YOU USED ALL AVAILABLE FREE TRANSLATIONS') ||
    upper.includes('INVALID LANGUAGE PAIR') ||
    upper.includes('QUERY LENGTH LIMIT EXCEEDED') ||
    upper.includes('PLEASE SELECT TWO DISTINCT LANGUAGES')
  )
}
