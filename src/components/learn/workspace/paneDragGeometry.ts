/**
 * **Geometry writing** for width dragging: write the left-column width directly onto
 * every element that consumes `--moji-pane-left`.
 *
 * Why not that CSS variable (conclusion of the second trace on 2026-12-04):
 * `--moji-pane-left` is an **inherited property**; changed once per frame during
 * drag, Blink marks the whole subtree 'inheritance changed, restyle' — measured
 * **~35ms UpdateLayoutTree per frame** (9215 nodes full recalc), while `Layout`
 * is only 0.2ms. So the stall is in style recalc, not layout. 35ms per frame =
 * under 30fps, and dragging feels 'stuttery'.
 *
 * Switch to writing inline geometry directly: touch only these few elements'
 * styles per action (their subtrees are each small), leave the inheritance chain
 * alone; recalc scope narrows from 'whole tree' to 'these few dozen nodes'.
 *
 * Note inline must carry `important`: the geometry rules in workspace.css are
 * themselves `!important` (to outweigh Tailwind positioning classes on components);
 * plain inline cannot beat them.
 *
 * **Teardown must 'restore', not 'delete'** (2026-12-04 pitfall): the tab strip
 * and grab bar's `left` are written by React itself on the style prop
 * (`var(--moji-pane-left)` / `calc(var(--moji-pane-left) - 0.1875rem)`). React
 * keeps a diff memory of style: after removeProperty, React thinks 'still the value
 * I set, no change' and does not write it back — so the tab strip is left with only
 * the className's `right-0`, pinned to the window's far right; the grab bar loses
 * its position and width can never be changed again. So on press we save the
 * handwritten value (including priority) as-is, and teardown writes it back as-is.
 */

/** Handwritten values saved on press, restored as-is at teardown (React's own style props are restored through it too) */
interface SavedInline {
  el: HTMLElement
  prop: string
  value: string
  priority: string
}

/** The geometry spots that move along during width drag (collected once on press; no new nodes attach mid-drag) */
export interface PaneGeometry {
  /** The tab strip at the side pane top */
  strip: HTMLElement
  /** The grab bar between the two columns */
  grab: HTMLElement
  /** Resident layer (web / video / terminal): make room for the left column */
  right: HTMLElement[]
  /** Body box (flex child): make room for the left column with margin */
  flex: HTMLElement[]
  /** Entry scan line (exists only for the moment the bar opens) */
  sweep: HTMLElement[]
  /** Floating toolbar in the right column */
  float: HTMLElement[]
  /** Left-column chat keepalive layer */
  left: HTMLElement[]
  /** Handwritten geometry these elements held before press (for teardown restore) */
  saved: SavedInline[]
}

export function collectPaneGeometry(
  box: HTMLElement,
  strip: HTMLElement,
  grab: HTMLElement,
): PaneGeometry {
  const all = (sel: string): HTMLElement[] =>
    Array.from(box.querySelectorAll<HTMLElement>(sel))
  const geom: PaneGeometry = {
    strip,
    grab,
    right: all('[data-doc-right]'),
    flex: all('[data-doc-right-flex]'),
    sweep: all('[data-doc-pane-sweep]'),
    float: all('[data-doc-float]'),
    left: all('[data-doc-left]'),
    saved: [],
  }
  // One-to-one with the `!important` geometry rules in workspace.css
  const take = (el: HTMLElement, prop: string): void => {
    geom.saved.push({
      el,
      prop,
      value: el.style.getPropertyValue(prop),
      priority: el.style.getPropertyPriority(prop),
    })
  }
  take(strip, 'left')
  take(grab, 'left')
  for (const el of geom.right) take(el, 'left')
  for (const el of geom.flex) take(el, 'margin-left')
  for (const el of geom.sweep) take(el, 'left')
  for (const el of geom.float) take(el, 'left')
  for (const el of geom.left) take(el, 'right')
  return geom
}

function put(el: HTMLElement, prop: string, value: string): void {
  el.style.setProperty(prop, value, 'important')
}

/** Left-column width (e.g. `"54%"`) written to all consumption points at once */
export function paintPaneGeometry(geom: PaneGeometry, leftPct: string): void {
  put(geom.strip, 'left', leftPct)
  put(geom.grab, 'left', `calc(${leftPct} - 0.1875rem)`)
  for (const el of geom.right) put(el, 'left', leftPct)
  for (const el of geom.flex) put(el, 'margin-left', leftPct)
  for (const el of geom.sweep) put(el, 'left', leftPct)
  for (const el of geom.float) put(el, 'left', `calc(${leftPct} + 0.75rem)`)
  for (const el of geom.left) put(el, 'right', `calc(100% - ${leftPct})`)
}

/** The previous width drag not yet restored (per container): must settle before the next press, otherwise the temporary value gets stored as the original */
const pendingHandBack = new WeakMap<HTMLElement, () => void>()

/**
 * Settle the previous width drag's pending account right away.
 *
 * Scenario: after release the commit is queued to idle, restore to rAF, and in
 * between the user presses the grab bar again. The elements still hold the previous
 * temporary percentage; if stored directly as the 'original value', teardown
 * permanently pins that intermediate width. So settle it on press first.
 */
export function flushPendingPaneGeometry(box: HTMLElement): void {
  const pending = pendingHandBack.get(box)
  if (!pending) return
  pendingHandBack.delete(box)
  pending()
}

/**
 * After release, **hand geometry control back** to `--moji-pane-left`.
 *
 * Cannot hard-wait two frames: the commit runs when queued to idle, and React
 * renders it into the variable on no guarantee. If order is reversed (restore
 * first, variable still old), the whole column jumps back to the old width then
 * springs forward again. So watch the container's own inline variable (React writes
 * there; reading it triggers no style recalc), restore once it catches up to the new
 * value; wait at most 30 frames, restore anyway if it does not catch up (restore
 * immediately on NaN / already-closed bar).
 */
export function handBackPaneGeometry(
  box: HTMLElement,
  geom: PaneGeometry,
  leftPct: string,
): void {
  const target = Number.parseFloat(leftPct)
  let tries = 0
  let raf = 0
  const finish = (): void => {
    if (raf) window.cancelAnimationFrame(raf)
    raf = 0
    pendingHandBack.delete(box)
    clearPaneGeometry(geom)
  }
  pendingHandBack.set(box, finish)
  const tick = (): void => {
    const current = Number.parseFloat(box.style.getPropertyValue('--moji-pane-left'))
    if (tries++ < 30 && Math.abs(current - target) > 0.05) {
      raf = window.requestAnimationFrame(tick)
      return
    }
    finish()
  }
  raf = window.requestAnimationFrame(tick)
}

/** **Restore** handwritten geometry to the pre-press state (not delete: the tab strip / grab bar's left belongs to React) */
export function clearPaneGeometry(geom: PaneGeometry): void {
  for (const { el, prop, value, priority } of geom.saved) {
    if (!el.isConnected) continue
    if (value) el.style.setProperty(prop, value, priority)
    else el.style.removeProperty(prop)
  }
  geom.saved = []
}
