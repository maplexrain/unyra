/**
 * Mermaid diagram rendering.
 *
 * marked renders the ```mermaid fence into a placeholder container (see
 * lib/documentFences.ts); here, after the DOM commits, the container becomes the
 * real SVG diagram. Two steps because:
 * - renderNote is a synchronous pure function that only produces an HTML string, can't
 *   produce the diagram;
 * - the drawing library (mermaid unpacks ~2MB) loads on demand; it isn't loaded at
 *   all when the document has no diagrams.
 */
import { t } from '../i18n'
import { openMermaidModal } from './mermaidModal'
import type { FenceRenderContext } from './fenceContext'

export const MERMAID_LANG = 'mermaid'

type MermaidApi = typeof import('mermaid').default

let cached: MermaidApi | null = null
let pending: Promise<MermaidApi | null> | null = null
let lastError = ''

function resolveMermaid(m: unknown): MermaidApi | null {
  const candidate = (m as { default?: unknown })?.default ?? m
  if (candidate && typeof (candidate as { render?: unknown }).render === 'function') {
    return candidate as MermaidApi
  }
  return null
}

export function loadMermaid(): Promise<MermaidApi | null> {
  if (cached) return Promise.resolve(cached)
  if (!pending) {
    pending = import('mermaid')
      .then((m) => {
        const api = resolveMermaid(m)
        if (api) {
          cached = api
        } else {
          lastError = t('Mermaid export error')
        }
        return api
      })
      .catch((err) => {
        lastError = err instanceof Error ? err.message : String(err)
        return null
      })
      .finally(() => {
        pending = null
      })
  }
  return pending
}

export function mermaidFallback(message: string, source: string, ctx: FenceRenderContext): string {
  return (
    `<div class="moji-mermaid moji-mermaid-error">` +
    `<div class="moji-mermaid-msg">${ctx.escape(message)}</div>` +
    `<pre><code>${ctx.escape(source.trim())}</code></pre>` +
    `</div>`
  )
}

export function mermaidBlock(source: string, ctx: FenceRenderContext): string {
  const raw = source.trim()
  if (!raw) return mermaidFallback(t('Diagram content is empty'), source, ctx)
  return (
    `<div class="moji-mermaid" data-mermaid="${ctx.attr(raw)}">` +
    `<div class="moji-mermaid-stage"></div>` +
    `<div class="moji-mermaid-hint">${t('Rendering diagram…')}</div>` +
    `</div>`
  )
}

let mermaidIdSeed = 0

function fail(el: HTMLElement, stage: HTMLElement, message: string, source: string): void {
  el.classList.add('moji-mermaid-error')
  el.querySelector('.moji-mermaid-hint')?.remove()
  const box = document.createElement('div')
  box.className = 'moji-mermaid-msg'
  box.textContent = message
  const pre = document.createElement('pre')
  const code = document.createElement('code')
  code.textContent = source
  pre.appendChild(code)
  stage.replaceChildren(box, pre)
}

function isDarkModeActive(): boolean {
  if (typeof document === 'undefined') return false
  const root = document.documentElement
  const dataTheme = root.getAttribute('data-theme')
  if (dataTheme === 'dark' || dataTheme === 'graphite' || dataTheme === 'navy' || dataTheme === 'contrast' || dataTheme === 'black' || dataTheme === 'cyber') {
    return true
  }
  if (root.classList.contains('dark')) return true
  if (dataTheme === 'system' || !dataTheme) {
    return typeof window !== 'undefined' && window.matchMedia('(prefers-color-scheme: dark)').matches
  }
  return false
}

/**
 * Compute and preserve the Mermaid diagram's natural intrinsic size, preventing a
 * small diagram from being forced to 100% container width and hugely stretched.
 */
export function computeMermaidSvgMaxWidth(
  styleMaxWidth?: string | null,
  viewBox?: string | null,
  widthAttr?: string | null,
): string {
  let naturalWidth = 0
  if (styleMaxWidth && styleMaxWidth.endsWith('px')) {
    naturalWidth = parseFloat(styleMaxWidth)
  } else {
    if (viewBox) {
      const parts = viewBox.trim().split(/[\s,]+/)
      if (parts.length === 4) {
        naturalWidth = parseFloat(parts[2])
      }
    }
    if (!naturalWidth && widthAttr && !widthAttr.includes('%')) {
      naturalWidth = parseFloat(widthAttr)
    }
  }

  if (naturalWidth > 0 && Number.isFinite(naturalWidth)) {
    return `min(100%, ${Math.round(naturalWidth)}px)`
  }
  return '100%'
}

/* ---------- Fold tall diagrams first ---------- */

/**
 * Max height a diagram shows before folding: beyond this, fold it up behind an
 * 'expand diagram' button.
 *
 * Why this exists: a vertical chain diagram grows linearly with node count — a dozen
 * nodes are **more than one screen**. It pushes the body off for a whole segment, and
 * you must scroll past a whole diagram before reading the next section; yet it only
 * takes half the width, leaving blank space elsewhere. After folding, the context
 * still fits one screen; expand for a closer look.
 *
 * The threshold is '60% of the window, capped at 460px': a tall window shows more, a
 * short one doesn't squeeze out the body. The CSS max-height must match this value
 * (see .moji-mermaid-tall in styles/code.css).
 */
export const MERMAID_FOLD_MAX_PX = 460
export const MERMAID_FOLD_VIEWPORT_RATIO = 0.58

/** Height allowed to show at this moment (px): pure function, window height supplied by the caller, easy to pin down */
export function mermaidFoldLimit(viewportHeight: number): number {
  return Math.min(MERMAID_FOLD_MAX_PX, Math.round(viewportHeight * MERMAID_FOLD_VIEWPORT_RATIO))
}

/** Whether this diagram should be folded */
export function shouldFoldMermaid(contentHeight: number, viewportHeight: number): boolean {
  return contentHeight > mermaidFoldLimit(viewportHeight)
}

/**
 * Measure once; fold if too tall. false means **not laid out yet, can't measure** (the
 * resident but hidden slice is display:none, scrollHeight 0) — the caller waits until
 * it actually shows before measuring.
 */
function foldIfTall(el: HTMLElement, stage: HTMLElement): boolean {
  const height = stage.scrollHeight
  if (height <= 0) return false
  if (!shouldFoldMermaid(height, window.innerHeight)) return true

  el.classList.add('moji-mermaid-tall')
  // Don't leave a second button when the same diagram mounts again (idempotent)
  el.querySelector('.moji-mermaid-fold')?.remove()
  const btn = document.createElement('button')
  btn.type = 'button'
  btn.className = 'moji-mermaid-fold'
  const sync = () => {
    const open = el.classList.contains('moji-mermaid-open')
    btn.textContent = open ? t('Collapse chart') : t('Expand chart')
    btn.setAttribute('aria-expanded', open ? 'true' : 'false')
  }
  btn.addEventListener('click', () => {
    el.classList.toggle('moji-mermaid-open')
    sync()
  })
  sync()
  el.appendChild(btn)
  return true
}

/* ---------- Label wrapping width ---------- */

/**
 * Label wrapping width (px): the **real knob for diagram height** (see the flowchart
 * note in initialize).
 *
 * The default 120 breaks a line of text in the middle into two, and the node grows a
 * line; widening to 'container width minus padding' keeps one-line text on one line,
 * shrinking nodes back from three lines to two. Upper bound 320 — wider is just blank
 * space (the longest line isn't that long anyway); lower bound 200 covers very narrow
 * panes. Fall back to 240 when the container width can't be measured (resident hidden
 * tab).
 */
export const MERMAID_WRAP_MIN = 200
export const MERMAID_WRAP_MAX = 320
export const MERMAID_WRAP_FALLBACK = 240

export function mermaidWrapWidth(containerWidth: number): number {
  if (!(containerWidth > 0)) return MERMAID_WRAP_FALLBACK
  // 56 = diagram block left/right padding (12×2) + the little margin arrows and box lines need
  return Math.round(Math.min(MERMAID_WRAP_MAX, Math.max(MERMAID_WRAP_MIN, containerWidth - 56)))
}

function hydrateOne(el: HTMLElement): (() => void) | null {
  const stage = el.querySelector<HTMLElement>('.moji-mermaid-stage')
  if (!stage) return null

  const raw = el.dataset.mermaid ? decodeURIComponent(el.dataset.mermaid) : ''
  if (!raw.trim()) {
    fail(el, stage, t('Diagram content is empty'), raw)
    return null
  }

  let disposed = false
  /** The observer that 'waits until it shows before measuring height' (see foldIfTall): disconnect it on unmount too */
  let foldCleanup: (() => void) | null = null

  const render = async () => {
    if (disposed) return
    const mermaid = await loadMermaid()
    if (disposed) return
    if (!mermaid) {
      fail(el, stage, lastError || t('Failed to load Mermaid library'), raw)
      return
    }

    const id = `moji-mermaid-${Date.now().toString(36)}-${(++mermaidIdSeed).toString(36)}`
    const isDark = isDarkModeActive()

    try {
      mermaid.initialize({
        startOnLoad: false,
        theme: isDark ? 'dark' : 'default',
        securityLevel: 'loose',
        fontFamily: 'inherit',
        fontSize: 13,
        /**
         * Flowchart layout: **letting every line of text fit** is the most effective way to
         * shrink the diagram.
         *
         * Flowcharts in teaching docs are mostly a vertical chain — ten nodes, two or three
         * lines each. The default `wrappingWidth: 120` breaks a long label ('water, sugar,
         * fat, protein, nucleic acid') mid-word ('water, sugar, fat, pro' / 'tein, nucleic acid'), adding a line to each node; a dozen
         * nodes stacked are more than one screen. After widening to 'container width minus
         * padding', text that fits on one line no longer wraps, and nodes go back from three
         * lines to two — the measured 10-node chain dropped from 1201px to 1006px, and words no
         * longer break in the middle (see mermaidWrapWidth).
         *
         * `nodeSpacing` / `rankSpacing` / `padding` are **not tuned here**: mermaid 12.x's
         * dagre layout uses the defaults on data4Layout (with `|| 50` fallback) that shadow
         * these flowchart keys entirely (see prepareLayoutForDagre's lookup order in source
         * and #7932); setting them has no effect — tried 0 to 160, node spacing didn't move,
         * all 40px.
         */
        flowchart: {
          useMaxWidth: true,
          htmlLabels: true,
          curve: 'basis',
          // Compute from this cell's current width: wide pane keeps one line if it fits, narrow pane doesn't wrap too finely
          wrappingWidth: mermaidWrapWidth(el.clientWidth),
        },
        sequence: {
          useMaxWidth: true,
          actorFontSize: 13,
          noteFontSize: 12,
          messageFontSize: 13,
        },
        themeVariables: {
          fontFamily: 'inherit',
          fontSize: '13px',
        },
      })
      const { svg, bindFunctions } = await mermaid.render(id, raw)
      if (disposed) return

      el.querySelector('.moji-mermaid-hint')?.remove()
      el.classList.remove('moji-mermaid-error')
      stage.innerHTML = svg
      const svgEl = stage.querySelector('svg')
      if (svgEl) {
        svgEl.style.maxWidth = computeMermaidSvgMaxWidth(
          svgEl.style.maxWidth,
          svgEl.getAttribute('viewBox'),
          svgEl.getAttribute('width'),
        )
        svgEl.style.height = 'auto'
        svgEl.style.display = 'inline-block'
      }
      bindFunctions?.(stage)

      // Top-right fullscreen zoom and pan-view buttons
      el.querySelector('.moji-mermaid-zoom')?.remove()
      const zoomBtn = document.createElement('button')
      zoomBtn.type = 'button'
      zoomBtn.className = 'moji-mermaid-zoom no-print'
      zoomBtn.title = t('View and zoom diagram fullscreen')
      zoomBtn.innerHTML = '<svg viewBox="0 0 24 24" width="14" height="14" stroke="currentColor" fill="none" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M15 3h6v6"></path><path d="M9 21H3v-6"></path><path d="M21 3l-7 7"></path><path d="M3 21l7-7"></path></svg>'
      zoomBtn.onclick = (e) => {
        e.stopPropagation()
        openMermaidModal(svg)
      }
      el.appendChild(zoomBtn)
      /*
       * Fold if too tall (see foldIfTall). If the height can't be measured (this slice is a
       * resident page that's display:none right now), wait until it actually shows before
       * measuring — otherwise a long diagram written in the background still pushes the
       * body off a screen when switched to.
       */
      if (!foldIfTall(el, stage)) {
        const io = new IntersectionObserver((entries) => {
          if (!entries.some((e) => e.isIntersecting)) return
          io.disconnect()
          if (!disposed) foldIfTall(el, stage)
        })
        io.observe(el)
        foldCleanup = () => io.disconnect()
      }
    } catch (err) {
      if (disposed) return
      // Clean up temporary nodes that may remain on body after mermaid.render fails
      const dangling = document.getElementById(id) ?? document.getElementById(`d${id}`)
      dangling?.remove()
      const msg = err instanceof Error ? err.message : String(err)
      fail(el, stage, t('Diagram syntax error: {0}', msg), raw)
    }
  }

  void render()

  return () => {
    disposed = true
    foldCleanup?.()
  }
}

/**
 * Mount every mermaid placeholder container in the root; returns a cleanup function.
 */
export function hydrateMermaid(root: HTMLElement): () => void {
  const cleanups: Array<() => void> = []
  for (const el of root.querySelectorAll<HTMLElement>('.moji-mermaid[data-mermaid]')) {
    const cleanup = hydrateOne(el)
    if (cleanup) cleanups.push(cleanup)
  }
  return () => {
    for (const fn of cleanups) fn()
  }
}

/**
 * Mermaid syntax guide for the teaching Agent (used in system prompts and guides).
 */
export const MERMAID_SYNTAX_GUIDE = `Diagrams and flowcharts: use three backticks + mermaid to insert diagrams (e.g. \`\`\`mermaid\nflowchart TD\n    A[Start] --> B[Process]\n\`\`\`).
- Supports standard Mermaid syntax including flowchart (flowchart / graph), sequence diagrams (sequenceDiagram), state diagrams (stateDiagram-v2), class diagrams (classDiagram), entity relationship diagrams (erDiagram), Gantt charts (gantt), pie charts (pie), etc.
- Suitable when explaining concept flow, state transitions, architecture relationships, and execution timing.
- Layout discipline (a huge diagram pushes prose away; readers must scroll a whole screen to reach the next paragraph):
  · No more than 8 nodes per diagram; split larger content into two or three diagrams (one stage each), or draw only the trunk and put details in prose;
  · Vertical layout (TD) suits only short chains of six stages or fewer; convert longer chains to horizontal (LR) or split the diagram — do not make a vertical line of a dozen stages;
  · Express each node label in one line; do not stack three lines with <br/>; if line breaks are truly needed, use at most two lines;
  · Do not place several diagrams back to back within the same section; put explanatory prose between diagrams.`
