import type { FunctionPlotOptions } from 'function-plot'
import { t } from '../i18n'
import { renderInline } from './markdown'
import { normalizePlotData } from './plotExpr'
import type { FenceRenderContext } from './fenceContext'

/** Language marker for the plot fence: ```plot + a JSON body */
export const PLOT_LANG = 'plot'

/**
 * Plotting expressions are eventually compiled to JS and executed (function-plot
 * sits on math-codegen's new Function), so a guard goes here: the expression only
 * needs math symbols; any browser/module object is rejected and falls back to
 * source display. Best-effort protection, not aiming for completeness.
 */
const PLOT_FORBIDDEN =
  /\b(?:window|document|globalThis|localStorage|sessionStorage|indexedDB|fetch|XMLHttpRequest|WebSocket|Worker|navigator|cookie|postMessage|require|eval|Function|constructor|prototype|process|import)\b|=>/

function plotFallback(message: string, source: string, ctx: FenceRenderContext): string {
  return (
    `<div class="moji-plot moji-plot-error">` +
    `<div class="moji-plot-msg">${ctx.escape(message)}</div>` +
    `<pre><code>${ctx.escape(source.trim())}</code></pre>` +
    `</div>`
  )
}

/**
 * Reserve the image's height during the placeholder phase.
 *
 * Why it must be reserved: the image is drawn **later** (the drawing library loads
 * dynamically when the browser is idle), and a finished plot inserts an svg about
 * 'width × 0.62' tall (max width 720 → 446px). Without reserving, the body jumps
 * a few hundred pixels the moment the image appears — this is how outline jumps
 * break: the target position is computed while the image below has no height, the
 * person just arrives, and the image pushes them down; it shows as 'one click does
 * nothing, click several times' (after a few clicks the image is drawn and it
 * aligns). After reservation the height is final from the start: the image 'fills a
 * pit already dug', and not a body character moves.
 *
 * Two values: if a height is hard-coded, reserve that (the drawn pixels match);
 * otherwise reserve by the drawn ratio. hydratePlots swaps this row to the real
 * height after draw / failure (result unchanged, just no longer estimated).
 */
function plotReserve(raw: string): string {
  try {
    const opts = JSON.parse(raw) as { height?: unknown }
    const h = typeof opts.height === 'number' && Number.isFinite(opts.height) && opts.height > 0 ? Math.round(opts.height) : 0
    return h ? `min-height:${h}px` : 'aspect-ratio:1/0.62'
  } catch {
    // If the JSON can't be read at all (hydratePlots gives an error card): reserve no height, let the error message expand itself
    return ''
  }
}

/**
 * plot fence → placeholder container. The real image mounts after DOM commit via
 * hydratePlots (renderNote is a synchronous pure function, can't produce an image;
 * the drawing library loads on demand).
 *
 * Also reused by the `<Plot>` built-in component in the `component` fence: the two
 * differ only in entry point; output and hydration path are identical.
 */
export function plotBlock(source: string, ctx: FenceRenderContext): string {
  const raw = source.trim()
  if (!raw) return plotFallback(t('The plot is empty'), source, ctx)
  if (PLOT_FORBIDDEN.test(raw)) return plotFallback(t('The plot expression contains disallowed content'), source, ctx)
  // Encode with encodeURIComponent before putting in the attribute, so quotes/newlines in JSON don't fight HTML escaping
  return (
    `<div class="moji-plot" data-plot="${ctx.attr(raw)}">` +
    `<div class="moji-plot-stage" style="${plotReserve(raw)}"></div>` +
    `<div class="moji-plot-hint">${t('Drawing the plot...')}</div>` +
    `</div>`
  )
}

/**
 * Plot rendering.
 *
 * marked renders the ```plot fence into a placeholder container (see lib/markdown.ts);
 * here, after DOM commit, the container becomes the real image. Two steps because:
 * - renderNote is a synchronous pure function that only produces an HTML string,
 *   can't produce an image;
 * - the drawing library (function-plot unpacks ~800KB) loads on demand; it isn't
 *   loaded at all when the document has no images.
 */

type PlotFn = (options: FunctionPlotOptions) => unknown

/** Successfully loaded function (only successful results are cached) */
let cached: PlotFn | null = null
/** In-flight load, to avoid a repeated import at the same moment */
let pending: Promise<PlotFn | null> | null = null
/** Last load failure reason, used to show the real error to the user */
let lastError = ''

/**
 * function-plot ships only a CJS build, and the default-export level differs across
 * bundling paths: dev pre-bundling mounts the whole module.exports on default (the
 * real function at default.default), while a production build is usually the
 * function directly. Probe candidates one by one instead of binding to one shape.
 */
function resolvePlotFn(m: unknown): PlotFn | null {
  const candidates = [
    (m as { default?: { default?: unknown } })?.default?.default,
    (m as { default?: unknown })?.default,
    m,
  ]
  for (const c of candidates) if (typeof c === 'function') return c as PlotFn
  return null
}

/**
 * Load the drawing library on demand.
 *
 * Only **successful** results are cached; failures aren't cached, so the next call
 * retries. This matters: in dev, Vite re-pre-bundling dependencies (e.g. after
 * adding a dependency) invalidates module addresses used in old pages, and the
 * dynamic import briefly errors; if this failure were cached as null, the page would
 * stay stuck on 'load failed' until a manual refresh. Not caching failures self-heals.
 */
function loadPlot(): Promise<PlotFn | null> {
  if (cached) return Promise.resolve(cached)
  if (!pending) {
    pending = import('function-plot')
      .then((m) => {
        const fn = resolvePlotFn(m)
        if (fn) cached = fn
        else lastError = t('The plot library has an unexpected export shape')
        return fn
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

/** Upper image width, avoiding over-stretch on wide screens; lower bound keeps it readable in narrow panes */
const MIN_WIDTH = 220
const MAX_WIDTH = 720
/** Only redraw when the width changes past this threshold, preventing frantic rearrangement while dragging the side bar */
const RESIZE_STEP = 16
/** Backoff retry interval (ms) after the drawing library fails to load; the error is shown only after retries are exhausted */
const RETRY_DELAYS = [300, 800, 1500]
/**
 * Idle time yielded to the browser on first draw.
 *
 * Drawing one plot is a synchronous d3 layout (measured 9~15ms each); five plots in
 * a doc is around 70ms. If this work ran right after the body mount, it'd crowd the
 * same frame as 'switching nodes', and the body would reach the screen half a beat
 * late for nothing. Deferred to an idle slot, the body appears first and images
 * follow — the placeholder 'drawing plot…' is already there, and the filling-in
 * reads as continuous. timeout is the fallback: it still draws when the main thread
 * stays busy.
 */
const IDLE_TIMEOUT = 120

/** Run fn when idle; returns a cancel function (falls back to setTimeout when the browser has no requestIdleCallback) */
function whenIdle(fn: () => void): () => void {
  const ric = (window as unknown as { requestIdleCallback?: (cb: () => void, o: { timeout: number }) => number })
    .requestIdleCallback
  if (!ric) {
    const timer = window.setTimeout(fn, 0)
    return () => window.clearTimeout(timer)
  }
  const cancel = (window as unknown as { cancelIdleCallback?: (id: number) => void }).cancelIdleCallback
  const id = ric(fn, { timeout: IDLE_TIMEOUT })
  return () => cancel?.(id)
}

/**
 * Mount every plot placeholder container in the root; returns a cleanup function
 * (cancel observers, drop in-flight renders). Callable repeatedly: React remounts
 * after every content change.
 */
export function hydratePlots(root: HTMLElement): () => void {
  const cleanups: Array<() => void> = []
  for (const el of root.querySelectorAll<HTMLElement>('.moji-plot[data-plot]')) {
    const cleanup = hydrateOne(el)
    if (cleanup) cleanups.push(cleanup)
  }
  return () => {
    for (const fn of cleanups) fn()
  }
}

function hydrateOne(el: HTMLElement): (() => void) | null {
  const stage = el.querySelector<HTMLElement>('.moji-plot-stage')
  if (!stage) return null

  const raw = el.dataset.plot ? decodeURIComponent(el.dataset.plot) : ''
  let options: FunctionPlotOptions | null = null
  try {
    const parsed: unknown = JSON.parse(raw)
    if (parsed && typeof parsed === 'object') options = parsed as FunctionPlotOptions
  } catch {
    options = null
  }
  if (!options || !Array.isArray(options.data) || options.data.length === 0) {
    fail(el, stage, t('The plot is malformed (a JSON object with data is required)'), raw)
    return null
  }
  const opts = options
  /*
   * The expression is normalized here: the function library's interval sampler can't
   * handle fractional powers (x^(1/3) returns an empty set, flooding warnings and
   * dropping the whole curve); rationale and boundaries in lib/plotExpr.ts.
   */
  const data = normalizePlotData(opts.data)

  let disposed = false
  let timer = 0
  let retry = 0
  let lastWidth = 0
  const detach: Array<() => void> = []

  // Use the stage element's width, not the outer container: the outer also has padding,
  // drawing by outer width makes the svg wider than the stage, then CSS shrinks it back, so coordinates and visuals diverge
  const currentWidth = () =>
    Math.max(MIN_WIDTH, Math.min(MAX_WIDTH, Math.floor(stage.clientWidth)))

  const render = async () => {
    if (disposed) return
    const width = currentWidth()
    if (width <= 0) return
    const plot = await loadPlot()
    // The component may have been unmounted / swapped content while waiting; drawing then would paint into a discarded node
    if (disposed) return
    if (!plot) {
      // Load failure is mostly a brief invalidation from dev dependency re-pre-bundling: don't write the error in stone, back off and retry a few times,
      // keeping the 'drawing' state meanwhile, so the user doesn't see a failure that would self-heal.
      if (retry < RETRY_DELAYS.length) {
        const wait = RETRY_DELAYS[retry++]
        window.clearTimeout(timer)
        timer = window.setTimeout(() => void render(), wait)
        return
      }
      fail(el, stage, lastError ? t('Failed to load the plot library: {0}', lastError) : t('Failed to load the plot library'), raw)
      return
    }
    const height =
      typeof opts.height === 'number' && opts.height > 0 ? opts.height : Math.round(width * 0.62)
    try {
      // function-plot appends; clear before redraw to avoid stacking multiple images
      stage.replaceChildren()
      plot({ ...opts, data, target: stage, width, height, disableZoom: opts.disableZoom ?? true })
      /*
       * It's drawn, but it may be **an image of nothing**: when the expression has no
       * value in the interval (outside domain, denominator zero, variable name not x),
       * the interval sampler returns an empty set — plot() doesn't throw, and the SVG
       * leaves only axes. The user can't see any reason for this silent blank, so a note
       * is added here.
       */
      if (!hasDrawableLine(stage)) {
        fail(el, stage, t('The plot drew no visible curve: the expression has no value over the plotted range (outside its domain, division by zero, or the variable is not x). Check the expression and the xAxis / yAxis range'), raw)
        return
      }
      // The placeholder row is an **estimate** (see plotReserve in lib/markdown): after draw, swap to the real height.
      // The swap is a 0.x-pixel correction, invisible to the eye, but from then on the pit's depth is fixed
      stage.style.aspectRatio = 'auto'
      stage.style.minHeight = height + 'px'
      el.querySelector('.moji-plot-hint')?.remove()
      // If it failed before (e.g. dependency repack), clear the error state after success
      el.classList.remove('moji-plot-error')
      applyPlotLabels(el, stage)
      // Interaction zoom disabled by default: d3-zoom hijacks the wheel, blocking page turning in long docs
      if (opts.disableZoom !== false) guardScroll(stage, detach)
      lastWidth = width
    } catch (err) {
      /*
       * A real exception must be **shown to the user**, not just dropped to the console:
       * the type error thrown by the drawing library (e.g.
       * "Cannot create property 'type' on string 'x'") is itself the most accurate
       * troubleshooting clue; a 'please check the expression and parameters' says nothing
       * at all. The console still keeps a copy (with stack); the card shows one plain
       * sentence + the raw error.
       */
      console.warn('[plot] Plot rendering failed:', err)
      const detail = err instanceof Error ? `${err.name}: ${err.message}` : String(err)
      fail(el, stage, t('Plotting failed: {0}', detail), raw)
    }
  }

  const schedule = () => {
    if (disposed) return
    window.clearTimeout(timer)
    timer = window.setTimeout(() => void render(), 120)
  }

  const ro = new ResizeObserver(() => {
    // Don't redraw when the container has no width: hidden tabs (see learn/resident) and the not-yet-laid-out phase both measure 0,
    // and drawing then would only produce the MIN_WIDTH squashed version, wasting one function-plot sampling pass.
    // RO will come again when it has width back; the picture fills in naturally.
    if (stage.clientWidth <= 0) return
    if (Math.abs(currentWidth() - lastWidth) >= RESIZE_STEP) schedule()
  })
  ro.observe(el)
  // Don't grab the first frame: wait until the body mounts and the browser is idle before drawing (see the note on whenIdle)
  const cancelIdle = whenIdle(() => void render())

  return () => {
    disposed = true
    cancelIdle()
    window.clearTimeout(timer)
    ro.disconnect()
    for (const off of detach) off()
  }
}

/**
 * function-plot's titles and axis labels are SVG <text> and can't lay out LaTeX
 * directly. Only labels **containing formula marks** are handled: an HTML overlay
 * (via renderInline → KaTeX) stacks at the original spot and hides the original
 * <text>; plain-text labels stay as-is in the SVG, avoiding needless rearrangement.
 * Position comes from the rendered getBoundingClientRect, so it follows the
 * adaptive scaling.
 */
function applyPlotLabels(el: HTMLElement, stage: HTMLElement): void {
  for (const n of Array.from(el.querySelectorAll('.moji-plot-label'))) n.remove()
  const svg = stage.querySelector('svg')
  if (!svg) return
  // Only go to the overlay when a formula mark appears: $...$ is KaTeX syntax, a backslash says it's a LaTeX command
  const markups = ['$', '\\']
  const els = Array.from(svg.querySelectorAll<SVGTextElement>('text.title, text.x.axis-label, text.y.axis-label'))
  // Convert by client coordinates: the container has border and padding, taking offset would push the overlay off the original text
  const base = el.getBoundingClientRect()
  for (const t of els) {
    const text = t.textContent ?? ''
    const r = t.getBoundingClientRect()
    if (!r.width && !r.height) continue
    const isTitle = t.classList.contains('title')
    /*
     * Two label kinds go to the HTML overlay:
     * 1. Those containing formula marks (SVG <text> can't lay out LaTeX);
     * 2. **Titles that are already wider than the container** — SVG text doesn't wrap,
     *    so a long title gets clipped on the right by .moji-plot's overflow:hidden (a
     *    user screenshot: the title's last characters are gone). Handed to the
     *    overlay, which wraps and trims the edge.
     */
    const tooWide = isTitle && r.width > el.clientWidth - 24
    if (!markups.some((m) => text.includes(m)) && !tooWide) continue
    const overlay = document.createElement('div')
    overlay.className = `moji-plot-label${isTitle ? ' moji-plot-label-title' : ''}`
    overlay.innerHTML = renderInline(text)
    overlay.style.left = `${r.left + r.width / 2 - base.left}px`
    overlay.style.top = `${r.top + r.height / 2 - base.top}px`
    el.appendChild(overlay)
    t.style.display = 'none'
    /*
     * Overlay edge trimming (titles hit this most easily).
     *
     * The overlay is absolute + translate(-50%,-50%), width decided by content: a long
     * title inside .moji-plot's overflow:hidden gets **clipped on the right** (user
     * screenshot: last characters gone). So measure once and do two things:
     * 1. If too wide, wrap (CSS opens white-space and max-width for the title), and move
     *    the anchor from 'vertically centered' to 'flow down from the original title
     *    top' — otherwise a two-line title pushes up into the image;
     * 2. If the anchor is itself near the edge (not enough width for two lines either),
     *    clamp left back inside the container; don't count on the parent not clipping.
     */
    const box = overlay.getBoundingClientRect()
    const pad = 8
    const avail = base.width - pad * 2
    /*
     * The criterion must also look at the **original text**: the overlay is absolute
     * (right edge auto), and it's squeezed into a narrow strip by the left offset from
     * the start (measured 298 in a 620 container); measuring it itself can't find
     * 'too wide'. r.width is the real width of that text in the SVG — that's the number
     * to compare.
     */
    if (r.width > avail || box.width > avail) {
      /*
       * Title wider than the container: **fill the available width to wrap**, and change
       * the anchor.
       *
       * Both must be written explicitly, not just a max-width:
       * 1. The overlay is absolute with right edge auto; the available width eats half
       *    into left (measured: a 620 container yielded only 298 width, four lines);
       * 2. The default transform is translate(-50%,-50%) (centered on the original
       *    title); a two-line title centered pushes up out of the container. The title
       *    becomes 'full one-line width, flowing down from the original title's top edge'.
       */
      if (isTitle) {
        overlay.style.width = `${avail}px`
        overlay.style.transform = 'translateY(0)'
        overlay.style.left = `${pad}px`
        overlay.style.top = `${r.top - base.top}px`
      } else {
        overlay.style.maxWidth = `${avail}px`
        const wrapped = overlay.getBoundingClientRect()
        const center = r.left + r.width / 2 - base.left
        const half = wrapped.width / 2
        overlay.style.left = `${Math.min(Math.max(center, half + pad), base.width - half - pad)}px`
      }
    }
  }
}

/**
 * Catch wheel/touch in the capture phase: stop it reaching d3-zoom (otherwise
 * scrolling becomes zooming), but don't preventDefault — the browser scrolls the
 * page as usual.
 */
function guardScroll(stage: HTMLElement, detach: Array<() => void>): void {
  const stop = (e: Event) => e.stopPropagation()
  for (const type of ['wheel', 'touchstart', 'touchmove']) {
    stage.addEventListener(type, stop, { capture: true })
    detach.push(() => stage.removeEventListener(type, stop, { capture: true }))
  }
}

/**
 * Whether a line is actually drawn on the image.
 *
 * The criterion looks at function-plot's product, not the expression itself: the
 * interval sampler creates a `path.line` for every series; when no points are
 * sampled the element still exists but `d` is an empty string — so 'element present
 * but no drawable d' is exactly 'the expression has no value in this interval'.
 * Scatter goes through `circle` (no path.line), which this criterion doesn't cover;
 * let it pass, so a normal scatter plot isn't misjudged as a failure.
 */
function hasDrawableLine(stage: HTMLElement): boolean {
  const lines = stage.querySelectorAll('path.line')
  if (!lines.length) return true
  for (const p of Array.from(lines)) {
    const d = p.getAttribute('d') ?? ''
    // At least two draw commands count as a line; a single M point can't be drawn
    if (d.length > 4 && (d.match(/[ML]/g)?.length ?? 0) >= 2) return true
  }
  return false
}

/* ---------- Fix entry: hand the error back to the mentor ---------- */

/**
 * Landing point for the 'let the mentor fix' button, registered by the host
 * (LearnWorkspace) at mount — same pattern as the chip's opener: the lib only
 * packs and hands out the error; who it's sent to and how, it doesn't know. No
 * registration (static export, standalone preview) → no button.
 */
type PlotFixHandler = (p: { reason: string; source: string }) => void

let plotFixHandler: PlotFixHandler | null = null

export function setPlotFixHandler(fn: PlotFixHandler | null): void {
  plotFixHandler = fn
}

function fixButton(reason: string, source: string): HTMLButtonElement | null {
  if (!plotFixHandler) return null
  const btn = document.createElement('button')
  btn.type = 'button'
  btn.className = 'moji-plot-fix'
  // No text: the icon is all there is; the description goes in title / aria-label
  btn.title = t('Ask the tutor to fix it')
  btn.setAttribute('aria-label', btn.title)
  // Wrench (lucide wrench path, same stroke scheme): hand-drawn inline; the lib layer doesn't import React
  btn.innerHTML =
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" ' +
    'stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
    '<path d="M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.77-3.77a6 6 0 0 1-7.94 7.94' +
    'l-6.91 6.91a2.12 2.12 0 0 1-3-3l6.91-6.91a6 6 0 0 1 7.94-7.94l-3.76 3.76z"/></svg>'
  btn.addEventListener('click', () => {
    btn.disabled = true
    btn.title = t('Sent to the tutor')
    plotFixHandler?.({ reason, source })
  })
  return btn
}

function fail(el: HTMLElement, stage: HTMLElement, message: string, source: string): void {
  el.classList.add('moji-plot-error')
  el.querySelector('.moji-plot-hint')?.remove()
  // If the image can't be drawn, don't keep its space: the error message takes whatever height it needs (see plotReserve in lib/markdown)
  stage.style.aspectRatio = 'auto'
  stage.style.minHeight = '0px'
  const box = document.createElement('div')
  box.className = 'moji-plot-msg'
  box.textContent = message
  const pre = document.createElement('pre')
  const code = document.createElement('code')
  code.textContent = source
  pre.appendChild(code)
  /*
   * Icon button and error copy on the **same line**: icon first, no background, no
   * border, clickability shown by color alone (the style the user set). Without the
   * host registration the button is absent and the copy sits on its own line.
   */
  const row = document.createElement('div')
  row.className = 'moji-plot-row'
  const btn = fixButton(message, source)
  if (btn) row.appendChild(btn)
  row.appendChild(box)
  stage.replaceChildren(row, pre)
}

/**
 * Syntax guide for the teaching Agent (written into the system prompt, kept in
 * sync with the implementation above).
 *
 * The system prompt keeps only the basic structure and root-rule needed for every
 * image; the full spellings of each data shape (parametric curve, polar, scatter,
 * vector, implicit) are in the design-resource component `Plot`'s signature,
 * queryable when needed via `api.design.component.get({ tag: 'Plot' })`.
 *
 * On graphType: function-plot's sampler is decided by graphType; the default
 * graphType is interval, which supports only linear / implicit. The `<Plot>` slot
 * converters for points, parametric, polar, vector, and implicit write a suitable
 * default graphType; it can still be overridden by attrs.graphType. Variable names
 * are fixed by the sampler's arguments: parametric uses t, polar uses theta.
 */
export const PLOT_SYNTAX_GUIDE = `Function plots: insert interactive plots via the <Plot> slot in a \`\`\`component fence (e.g. \`<Plot><div #fn>x^2</div></Plot>\`).
- Tag body contains only #slots: optional #title, #xAxis, #yAxis; multiple #fn / #parametric / #polar / #points / #vector / #implicit; multiple #annotation.
- xAxis / yAxis are configuration slots, not variable names: set ranges with \`<div #xAxis domain="-5,5"></div>\`; function variables are fixed as x (t for parametric, theta for polar) and need no declaration.
- Write multiplication explicitly (*); write square roots as sqrt(x) or nthRoot(x, 3) and avoid fractional exponents. For complete attributes of advanced forms (parametric curves, polar, scatter, vectors, implicit functions), query \`api.design.component.get({ tag: 'Plot' })\`; legacy JSON still works, but new documents should not write JSON.`
