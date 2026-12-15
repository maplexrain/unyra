/**
 * Formula hydration after render: replace the `[data-latex]` placeholders left by render.ts
 * with KaTeX.
 *
 * Why it is split in two steps (see the mathPlaceholder note in render.ts): one formula's KaTeX
 * output is MathML plus HTML glyphs, a few KB and dozens of nodes; a lecture with hundreds of
 * formulas totals several MB and tens of thousands of nodes. Computing all of that in the
 * render frame makes opening and scrolling janky.
 *
 * Strategy here:
 * - the first few dozen formulas in the body render **synchronously** — first paint should not
 *   show a screen of TeX source before flipping to formulas;
 * - the rest go through an IntersectionObserver, rendered when nearby (600px margin above and
 *   below);
 * - formula text is cached per session: the same formula appearing in multiple places (lecture
 *   examples, exercises) renders once.
 *
 * The placeholder carries no font / spacing classes: those would take effect with the KaTeX
 * glyphs after rendering, and something like `font-mono` would lay the formula out crooked. The
 * placeholder carries only a `latex-math` marker.
 */
import { renderLatexMath } from './math'

/** Number of formulas rendered synchronously for first paint: about two or three screens' worth; beyond that, wait for scrolling */
const EAGER = 24

/** Formula cache: keyed by 'inline/block + source'; only the most recent few hundred are kept (repeated formulas are common in lectures) */
const cache = new Map<string, string>()
const CACHE_LIMIT = 400

function renderSlot(el: HTMLElement): void {
  const tex = el.getAttribute('data-latex')
  if (tex === null) return
  const display = el.getAttribute('data-latex-display') === '1'
  const key = (display ? 'D' : 'I') + tex
  let html = cache.get(key)
  if (html === undefined) {
    html = renderLatexMath(tex, display)
    if (cache.size >= CACHE_LIMIT) cache.clear()
    cache.set(key, html)
  }
  el.innerHTML = html
  el.removeAttribute('data-latex')
  el.removeAttribute('data-latex-display')
  el.classList.add('latex-math-live')
}

/**
 * Fill in the formula placeholders under root with KaTeX; returns the cleanup function that
 * disconnects pending observations.
 *
 * In environments without IntersectionObserver (tests, very old shells), render everything
 * directly — slower, but at least no screen of TeX source is left behind.
 */
export function hydrateLatexMath(root: HTMLElement): () => void {
  const slots = Array.from(root.querySelectorAll<HTMLElement>('[data-latex]'))
  if (!slots.length) return () => {}

  for (const el of slots.slice(0, EAGER)) renderSlot(el)
  const pending = slots.slice(EAGER)
  if (!pending.length) return () => {}

  if (typeof IntersectionObserver === 'undefined') {
    for (const el of pending) renderSlot(el)
    return () => {}
  }

  /*
   * Formulas entering the viewport are not all rendered at once: a screen may hold dozens, each
   * around a millisecond, and doing them all in one frame drops to tens of milliseconds — a visible
   * hitch while scrolling. Here they are sliced by frame: at most 8ms per frame, the rest queued
   * to the next. Formulas start rendering 600px above, so after slicing they still finish before
   * entering view.
   */
  const queue: HTMLElement[] = []
  let frame = 0
  const pump = () => {
    frame = 0
    const start = performance.now()
    while (queue.length && performance.now() - start < 8) {
      const el = queue.shift()
      if (el) renderSlot(el)
    }
    if (queue.length) frame = requestAnimationFrame(pump)
  }
  const enqueue = (el: HTMLElement) => {
    queue.push(el)
    if (!frame) frame = requestAnimationFrame(pump)
  }

  const observer = new IntersectionObserver(
    (entries) => {
      for (const entry of entries) {
        if (!entry.isIntersecting) continue
        const el = entry.target as HTMLElement
        observer.unobserve(el)
        enqueue(el)
      }
    },
    // 600px margin on both sides: formulas render before entering view, so they do not 'pop in' one by one while scrolling
    { rootMargin: '600px 0px 600px 0px' },
  )
  for (const el of pending) observer.observe(el)
  return () => {
    observer.disconnect()
    queue.length = 0
    if (frame) cancelAnimationFrame(frame)
  }
}
