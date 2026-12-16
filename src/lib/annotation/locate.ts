/**
 * 'Locate an annotation spot' in the doc page: used when clicking an entry in the annotation
 * statistics bar.
 *
 * Annotations in the body are these `.moji-anno[data-anno-term]` spans (see lib/annotation/dom);
 * when one term is split by formulas / inline elements it leaves several spans, **adjacent** with
 * only whitespace text between — so first group adjacent spans into one spot, then pick the nth via
 * occurrence.
 *
 * Returns false when not found (body rewritten, term gone); the caller decides whether to prompt.
 */

/** All spans of one term in the body (document order) */
export function annotSpansOf(root: HTMLElement, term: string): HTMLElement[] {
  return Array.from(root.querySelectorAll<HTMLElement>('.moji-anno')).filter((el) => el.dataset.annoTerm === term)
}

function adjacent(a: HTMLElement, b: HTMLElement): boolean {
  if (a.nextSibling === b) return true
  let n: Node | null = a.nextSibling
  while (n) {
    if (n === b) return true
    // Only whitespace text allowed between (a flattened term often has a space between segments)
    if (n.nodeType === Node.TEXT_NODE && (n.textContent ?? '').trim() === '') {
      n = n.nextSibling
      continue
    }
    return false
  }
  return false
}

/** Group spans of the same term by whether they are one and the same spot */
export function groupAnnotSpans(spans: HTMLElement[]): HTMLElement[][] {
  const groups: HTMLElement[][] = []
  for (const sp of spans) {
    const last = groups[groups.length - 1]
    const prev = last && last[last.length - 1]
    if (prev && adjacent(prev, sp)) last.push(sp)
    else groups.push([sp])
  }
  return groups
}

/** Flash once (no background change; just an outline restored after 1.2s) */
function flash(spans: HTMLElement[]): void {
  const saved = spans.map((el) => ({
    el,
    outline: el.style.outline,
    offset: el.style.outlineOffset,
    radius: el.style.borderRadius,
  }))
  for (const el of spans) {
    el.style.outline = '2px solid rgba(255,190,40,0.95)'
    el.style.outlineOffset = '2px'
    el.style.borderRadius = '2px'
  }
  window.setTimeout(() => {
    for (const s of saved) {
      if (!s.el.isConnected) continue
      s.el.style.outline = s.outline
      s.el.style.outlineOffset = s.offset
      s.el.style.borderRadius = s.radius
    }
  }, 1200)
}

/**
 * Scroll the target to the middle of the body scroll area.
 *
 * scrollIntoView is not used: the persistent body layer switches tabs when hidden, and its smooth
 * animation gets interrupted by layout / scroll restore in the same activation, ending back in
 * place (the user only sees a flash with no scroll). Measure the target's relative position to the
 * scroll container directly and write scrollTop; unaffected by the ancestor chain or animation
 * races.
 */
function scrollToCenter(el: HTMLElement): void {
  const box = el.closest<HTMLElement>('.doc-reader-scroll')
  if (!box) {
    el.scrollIntoView({ block: 'center' })
    return
  }
  const boxRect = box.getBoundingClientRect()
  const rect = el.getBoundingClientRect()
  const top = box.scrollTop + (rect.top - boxRect.top) - (box.clientHeight - rect.height) / 2
  box.scrollTo({ top: Math.max(0, top), behavior: 'smooth' })
}

/**
 * Scroll to the occurrence-th spot and flash it. Out-of-range occurrence falls back to the last one;
 * returns false if none are found.
 */
export function revealAnnotation(root: HTMLElement | null, term: string, occurrence = 0): boolean {
  const t = term.trim()
  if (!root || !t) return false
  const groups = groupAnnotSpans(annotSpansOf(root, t))
  if (!groups.length) return false
  const target = groups[Math.min(Math.max(0, occurrence), groups.length - 1)]
  scrollToCenter(target[0])
  flash(target)
  return true
}

/**
 * Locate by annotation id and flash once.
 *
 * When a term has multiple spots, term + occurrence are only the legacy fallback; new data reads the
 * data-anno-id on the span directly, flashing whichever entry was clicked.
 */
export function revealAnnotationById(root: HTMLElement | null, id: string): boolean {
  if (!root || !id) return false
  const spans = Array.from(root.querySelectorAll<HTMLElement>('.moji-anno')).filter(
    (el) => el.dataset.annoId === id,
  )
  if (!spans.length) return false
  scrollToCenter(spans[0])
  flash(spans)
  return true
}
