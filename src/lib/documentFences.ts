/**
 * Built-in document fences: the single registry for all ` ```lang ` syntax.
 *
 * There is **no plugin extension point here** anymore. The old 'Markdown document plugin' category
 * bundled fences, body rules, and DOM hydration into the plugin registry, so document capabilities
 * could be registered by external scripts or toggled off. Now these capabilities are a fixed built-in
 * set:
 * - At parse time: `renderDocumentFence(lang, source, info)` produces HTML synchronously;
 * - At mount time: `hydrateDocumentFences(root)` runs drawing, charts, video, code highlight, and
 *   copy menus in one pass.
 *
 * Compatibility: the historically written ```plot / ```mermaid / ```videos / ```quote / ```aiqa /
 * ```pisc / ```component syntax are all kept, parsing and rendering reuse the original
 * implementations verbatim. Built-in components such as `<Plot>` inside the `component` fence also
 * reuse the same renderers (see componentBlock/fenceRenderers).
 */
import { hydrateCodeBlocks } from './codeHighlight'
import { hydrateCodeRun } from './codeBlockMenu'
import { hydratePlots, plotBlock, PLOT_LANG } from './plot'
import { hydrateMermaid, mermaidBlock, MERMAID_LANG } from './mermaid'
import { hydrateVideos, videosBlock, VIDEOS_LANG } from './videosBlock'
import { hydrateQuotes, quoteBlock, QUOTE_LANG } from './quoteBlock'
import { hydrateAiqa, aiqaBlock, AIQA_LANG } from './aiqaBlock'
import { hydratePisc, piscBlock, PISC_LANG } from './pisc'
import { componentBlock } from './componentBlock'
import { COMPONENT_LANG } from './componentBlock/types'
import { escapeHtml, encodeAttr, type FenceRenderContext } from './fenceContext'

export interface DocumentFenceDef {
  /** Fence language identifier, case-insensitive */
  lang: string
  /** Human-readable name (used on the settings page / component catalog / tests) */
  name: string
  /** Source → placeholder HTML; must be synchronous */
  render(source: string, ctx: FenceRenderContext, info?: string): string
}

const RENDER_CTX: FenceRenderContext = { escape: escapeHtml, attr: encodeAttr }

/**
 * The fence table is **built lazily**: plot imports `markdown` to render inline formulas, and
 * markdown imports this file back. Reading each fence's LANG constant at module evaluation time
 * would leave one undefined via the circular dependency (hit in tests when markdown is imported
 * first). The table is built on first real render/query, by which point all modules have evaluated.
 */
let fenceList: DocumentFenceDef[] | null = null
let fenceByLang: Map<string, DocumentFenceDef> | null = null

function fences(): DocumentFenceDef[] {
  if (!fenceList) {
    fenceList = [
      { lang: PLOT_LANG, name: 'Function plot', render: (source, ctx) => plotBlock(source, ctx) },
      { lang: MERMAID_LANG, name: 'Chart', render: (source, ctx) => mermaidBlock(source, ctx) },
      { lang: VIDEOS_LANG, name: 'Video episode chain', render: (source, ctx) => videosBlock(source, ctx) },
      { lang: QUOTE_LANG, name: 'Source quote', render: (source, ctx) => quoteBlock(source, ctx) },
      { lang: AIQA_LANG, name: 'AI Q&A assessment', render: (source, ctx) => aiqaBlock(source, ctx) },
      { lang: PISC_LANG, name: 'Parameterized interactive simulation', render: (source, ctx, info) => piscBlock(source, ctx, info) },
      { lang: COMPONENT_LANG, name: 'Structured teaching layout component', render: (source, ctx, info) => componentBlock(source, ctx, info) },
    ]
  }
  return fenceList
}

function byLang(): Map<string, DocumentFenceDef> {
  if (!fenceByLang) fenceByLang = new Map(fences().map((f) => [f.lang.toLowerCase(), f]))
  return fenceByLang
}

/** All built-in fences (in render dispatch order) */
export function documentFences(): readonly DocumentFenceDef[] {
  return fences()
}

/** Whether a language has a built-in fence; unknown languages fall back to marked's ordinary code block */
export function hasDocumentFence(lang: string): boolean {
  return byLang().has(lang.trim().toLowerCase())
}

/**
 * Render a source snippet with a built-in fence. Exceptions are caught here: one broken block should
 * not fail the whole document; on null marked falls back to a plain code block.
 */
export function renderDocumentFence(lang: string, source: string, info = ''): string | null {
  const def = byLang().get(lang.trim().toLowerCase())
  if (!def) return null
  try {
    const html = def.render(source, RENDER_CTX, info)
    return typeof html === 'string' ? html : null
  } catch (err) {
    console.warn(`[fence] Built-in fence "${def.lang}" render failed:`, err)
    return null
  }
}

/**
 * Unified hydration after document mount: drawing, charts, video picker, quote, AIQA, PISC, and finally
 * highlight + copy menu for all code blocks.
 *
 * The returned cleanup functions run in reverse registration order, cancelling observers and in-flight
 * renders.
 */
export function hydrateDocumentFences(root: HTMLElement): () => void {
  const cleanups: Array<() => void> = []
  const add = (fn: (() => void) | void) => {
    if (typeof fn === 'function') cleanups.push(fn)
  }

  add(hydratePlots(root))
  add(hydrateMermaid(root))
  add(hydrateVideos(root))
  add(hydrateQuotes(root))
  add(hydrateAiqa(root))
  add(hydratePisc(root))
  add(hydrateCodeBlocks(root))
  add(hydrateCodeRun(root))

  return () => {
    for (let i = cleanups.length - 1; i >= 0; i -= 1) {
      try {
        cleanups[i]!()
      } catch (err) {
        console.warn('[documentFences] cleanup failed', err)
      }
    }
  }
}
