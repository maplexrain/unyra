/**
 * Code block highlighting (DOM layer): swap the body's `<pre><code class="language-x">` for colored
 * tokens.
 *
 * Why it runs after DOM submission (same approach as lib/plot): tokenization is **async** — grammar
 * and the oniguruma wasm download on demand; renderNote is a synchronous pure function and its output
 * is cached by source. So at parse time only marked's default `<pre><code>` (plain text) remains, and
 * colors are added here.
 *
 * This layer does only four things: find blocks, recognize language, call the grammar layer for
 * tokens, write tokens back to the DOM. How colors arise is its business (that is CSS variables; see
 * src/syntax/Theme.ts).
 *
 * Used by two places: the built-in `code-highlight` plugin (body and AI messages go through it) and
 * export (exportDoc awaits once before serializing, so the export artifact has colors).
 */
import { resolveLanguageId } from '../syntax/LanguageAliases'
import { highlight } from '../syntax/SyntaxHighlighter'
import { AUTO_THEME, renderHighlight, type CodeTheme } from '../syntax/Theme'

/** Mark processed blocks to avoid repeated scanning and writing (React re-mounts on every re-render) */
const MARK = 'mojiHl'

/* ---------- Render result cache ---------- */

/**
 * Cache of 'highlighted HTML'.
 *
 * The grammar layer already caches tokenization results; this layer caches the **assembled string**:
 * AI messages are re-rendered repeatedly during streaming, and reassembling spans for the same code
 * each time is repeated labor on a big string. The key carries the theme id: switching theme swaps
 * the cache, tokenization is still reused (these are two things, do not mix).
 */
const CACHE_MAX_ENTRIES = 128
const CACHE_MAX_CHARS = 4 * 1024 * 1024
const htmlCache = new Map<string, string>()
let htmlCacheChars = 0

function cachedHtml(key: string): string | undefined {
  const hit = htmlCache.get(key)
  if (hit === undefined) return undefined
  htmlCache.delete(key)
  htmlCache.set(key, hit)
  return hit
}

function putHtml(key: string, html: string): void {
  htmlCache.set(key, html)
  htmlCacheChars += key.length + html.length
  while ((htmlCache.size > CACHE_MAX_ENTRIES || htmlCacheChars > CACHE_MAX_CHARS) && htmlCache.size > 1) {
    const oldest = htmlCache.keys().next().value as string
    const value = htmlCache.get(oldest)
    htmlCache.delete(oldest)
    htmlCacheChars -= oldest.length + (value?.length ?? 0)
  }
}

/** Clear the cache (for tests) */
export function clearCodeBlockCache(): void {
  htmlCache.clear()
  htmlCacheChars = 0
}

/* ---------- DOM ---------- */

/**
 * Recognize the language from the `<code>` class (marked's output is `class="language-js"`).
 * Pulled out on its own because this is the only 'parsing' in this layer; the rest is DOM movement;
 * it also lets tests pin it directly.
 */
export function languageOfClass(className: string): string | null {
  const m = /language-([\w+#.-]+)/i.exec(className)
  return m ? resolveLanguageId(m[1]) : null
}

/** This block's languageId; null when no language is written or it is unrecognized (treated as plain text) */
function languageOf(code: HTMLElement): string | null {
  return languageOfClass(code.className)
}

/**
 * Let an **already processed** block participate in highlighting again.
 *
 * For cases where 'React reuses the same <code> node and only swaps the body' (tool bubbles in chat:
 * parameter and result are small code blocks updated in place). If the marker is not cleared,
 * pendingBlocks thinks the block is done and does not color the swapped body — but the DOM node is the
 * same, and the marker does not disappear on its own.
 */
export function forgetCodeBlock(code: HTMLElement): void {
  delete code.dataset[MARK]
}

/** Find code blocks in this DOM slice that have not been processed yet (marked's output is always pre > code) */
function pendingBlocks(root: HTMLElement): HTMLElement[] {
  const out: HTMLElement[] = []
  for (const code of Array.from(root.querySelectorAll<HTMLElement>('pre > code'))) {
    if (!code.dataset[MARK]) out.push(code)
  }
  return out
}

function paint(pre: HTMLElement, code: HTMLElement, html: string, style: Record<string, string>): void {
  for (const [name, value] of Object.entries(style)) pre.style.setProperty(name, value)
  // What is written here is our own assembled HTML (all text escaped, spans carry only class), not external input
  code.innerHTML = html
  code.dataset[MARK] = 'done'
}

/**
 * Highlight every code block in root (async, await it finishing).
 *
 * Sequential rather than Promise.all: a dozen code blocks in one document wanting grammar and
 * tokenizing at once would only saturate the main thread; one by one, whichever finishes first gets
 * colored first. The export path needs 'await it finishing'; the body path does not care (see
 * hydrateCodeBlocks).
 */
export async function highlightCodeIn(
  root: HTMLElement,
  theme: CodeTheme = AUTO_THEME,
  /** Caller changes its mind midway (DOM swapped away): give true, so the remaining blocks are skipped */
  abandoned?: () => boolean,
): Promise<void> {
  for (const code of pendingBlocks(root)) {
    if (abandoned?.()) return
    const pre = code.parentElement
    if (!pre) continue
    const text = code.textContent ?? ''
    const languageId = languageOf(code)
    // Mark first: this block is mine; the page does not reprocess it on re-mount
    code.dataset[MARK] = languageId ? 'pending' : 'plain'
    if (!languageId || !text.trim()) continue

    const key = theme.id + '\u0000' + languageId + '\u0000' + text
    const hit = cachedHtml(key)
    if (hit !== undefined) {
      paint(pre, code, hit, {})
      continue
    }

    const result = await highlight(text, languageId)
    // During the hundreds of ms waiting for grammar, this DOM may already have been swapped away (tab switched, message re-rendered)
    if (abandoned?.() || !code.isConnected) continue
    const rendered = renderHighlight(result, theme)
    if (!rendered.html) continue
    putHtml(key, rendered.html)
    paint(pre, code, rendered.html, rendered.style)
  }
}

/**
 * Mounted version: **does not wait**, returns a cleanup function (same timing and contract as
 * lib/plot's hydratePlots). On cleanup the in-flight block is discarded — the DOM is about to be
 * dropped by React; writing into it now means writing into a dead node.
 */
export function hydrateCodeBlocks(root: HTMLElement, theme: CodeTheme = AUTO_THEME): () => void {
  let disposed = false
  void highlightCodeIn(root, theme, () => disposed).catch((err: unknown) => {
    console.warn('[code] Code block highlighting failed', err)
  })
  return () => {
    disposed = true
  }
}
