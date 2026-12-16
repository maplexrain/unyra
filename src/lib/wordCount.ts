/**
 * This module owns: document word/character counting logic.
 *
 * Two counting modes:
 * 1. Edit mode (source view): count source characters (excluding pure whitespace);
 * 2. Preview mode (rendered view): count only the 'visible text' the user actually sees
 *    (filtering Markdown syntax marks, HTML tags, KaTeX internal MathML, code run buttons
 *    and output, and other misc items).
 */

/** Count source characters (excluding whitespace) */
export function countSourceWords(source: string): number {
  if (!source) return 0
  return source.replace(/\s/g, '').length
}

/** Selectors for non-body / invisible / interactive components to remove */
const EXCLUDE_SELECTORS = [
  'script',
  'style',
  'template',
  '.katex-mathml',
  '.moji-run-menu',
  '.moji-run-out',
  '.no-print',
]

/** Block-removal regex for fallback environments (e.g. Node without DOMParser) */
const BLOCK_CLEANERS = [
  /<script\b[^<]*(?:(?!<\/script>)<[^<]*)*<\/script>/gi,
  /<style\b[^<]*(?:(?!<\/style>)<[^<]*)*<\/style>/gi,
  /<span class="katex-mathml"[\s\S]*?<\/span>/gi,
  /<div class="moji-run-(?:menu|out)"[\s\S]*?<\/div>/gi,
]

const htmlWordCountCache = new Map<string, number>()
const HTML_WORD_CACHE_MAX = 64

/** Extract visible text character count from a rendered HTML string */
export function countVisibleWordsFromHtml(html: string): number {
  if (!html || typeof html !== 'string') return 0
  const cached = htmlWordCountCache.get(html)
  if (cached !== undefined) return cached

  let count = 0
  if (typeof DOMParser !== 'undefined') {
    try {
      const doc = new DOMParser().parseFromString(html, 'text/html')
      for (const sel of EXCLUDE_SELECTORS) {
        doc.querySelectorAll(sel).forEach((el) => el.remove())
      }
      const text = doc.body.textContent || ''
      count = text.replace(/\s/g, '').length
    } catch {
      // Fall back to regex cleaning
    }
  }

  if (count === 0 && html.trim()) {
    // Fallback regex cleaning
    let cleaned = html
    for (const re of BLOCK_CLEANERS) {
      cleaned = cleaned.replace(re, '')
    }
    cleaned = cleaned.replace(/<[^>]+>/g, '')
    count = cleaned.replace(/\s/g, '').length
  }

  if (htmlWordCountCache.size >= HTML_WORD_CACHE_MAX) {
    const oldest = htmlWordCountCache.keys().next().value
    if (oldest) htmlWordCountCache.delete(oldest)
  }
  htmlWordCountCache.set(html, count)
  return count
}

/** Extract actual visible text character count from a rendered container DOM node */
export function countVisibleWords(container: HTMLElement | null, fallbackHtml?: string): number {
  if (fallbackHtml) {
    return countVisibleWordsFromHtml(fallbackHtml)
  }
  if (!container || typeof document === 'undefined') {
    return 0
  }
  try {
    const clone = container.cloneNode(true) as HTMLElement
    for (const sel of EXCLUDE_SELECTORS) {
      clone.querySelectorAll(sel).forEach((el) => el.remove())
    }
    const text = clone.textContent || ''
    return text.replace(/\s/g, '').length
  } catch {
    return 0
  }
}
