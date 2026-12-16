/**
 * Locate and highlight for 'explain' quotes.
 *
 * A message bubble in the user chat shows a clickable cited segment; clicking returns to the note
 * and flashes the corresponding text, so the reader immediately knows what this message asks about.
 * Note and message components are separated by several layers, so the same module-level callback
 * registry as node links is used: registered when the note component mounts, called on bubble click.
 *
 * Location has two paths: **source range** (coordinates measured at selection time, see lib/sourceMap)
 * and **text matching** (fallback). The former wins — when the same word appears several times in the
 * body, text matching hits only the first, and clicking the second citation flashes the first spot.
 */

import { mapSourceToRange } from './sourceMap'
import { SKIP_SELECTOR } from './textNodes'

export interface QuoteRef {
  /** Selected rendered text; also the fallback location basis when position cannot be measured */
  text: string
  /** This segment's character range in the Markdown source (measured at selection time by mapRangeToSource) */
  start?: number
  end?: number
}

let handler: ((q: QuoteRef) => void) | null = null

/** Register the current note's highlight implementation; returns a cleanup (pass null to unregister) */
export function setQuoteFocusHandler(fn: ((q: QuoteRef) => void) | null): void {
  handler = fn
}

/** Request highlight of one citation; silently ignored when no locatable note exists */
export function focusQuote(q: QuoteRef): boolean {
  if (!handler) return false
  handler(q)
  return true
}

/** Text in these structures does not participate in locating: formula glyphs differ from source after rendering, and code blocks should not be highlighted either */

const FLASH_CLASS = 'moji-quote-flash'
const FLASH_MS = 1600

/**
 * Locate the text for needle in root and play one highlight animation.
 *
 * A selection may span multiple text nodes / elements, so text nodes are first flattened into one
 * string (whitespace folded) before searching, then mapped back to (node, offset) to build the Range.
 * The animation uses an absolutely positioned overlay rather than a wrapping element — root's content
 * is hosted by code outside React, and wrapping would leave structural changes.
 */
export function flashText(root: HTMLElement, needle: string): boolean {
  const target = needle.replace(/\s+/g, ' ').trim()
  if (!target) return false
  const doc = root.ownerDocument
  const win = doc.defaultView
  if (!win) return false

  // Flatten: each char of the flat string records which text node and which char offset it came from
  const walker = doc.createTreeWalker(root, 4 /* SHOW_TEXT */, {
    acceptNode(node) {
      const parent = node.parentElement
      if (!parent || parent.closest(SKIP_SELECTOR)) return 2 /* FILTER_REJECT */
      return (node as Text).data ? 1 /* FILTER_ACCEPT */ : 2
    },
  })
  const points: Array<{ node: Text; offset: number }> = []
  let flat = ''
  let prevSpace = false
  let n = walker.nextNode()
  while (n) {
    const t = n as Text
    const s = t.data
    for (let i = 0; i < s.length; i++) {
      const ch = s[i]
      if (ch === ' ' || ch === '\t' || ch === '\n' || ch === '\r' || ch === '\u3000') {
        if (prevSpace) continue
        flat += ' '
        points.push({ node: t, offset: i })
        prevSpace = true
      } else {
        flat += ch
        points.push({ node: t, offset: i })
        prevSpace = false
      }
    }
    n = walker.nextNode()
  }

  // If the selection crosses formulas / code (skipped), the whole-string match misses; fall back to the shorter reliable prefix
  const candidates = [target]
  if (target.length > 24) candidates.push(target.slice(0, 24))
  let idx = -1
  let len = 0
  for (const c of candidates) {
    const at = flat.indexOf(c)
    if (at >= 0) {
      idx = at
      len = c.length
      break
    }
  }
  if (idx < 0) return false

  const start = points[idx]
  const last = points[idx + len - 1]
  const range = doc.createRange()
  range.setStart(start.node, start.offset)
  range.setEnd(last.node, last.offset + 1)
  return reveal(root, range)
}

/**
 * Highlight one citation: **return to the place by source range first**, falling back to text matching
 * only when it cannot be measured.
 *
 * The range was measured at selection time and says 'the user selected this place'; the text says
 * 'there is such a string in the body'. When a word appears several times, only the former can tell
 * them apart — this is the root of the bug where 'explain citations always land on the first spot'.
 */
export function flashQuote(root: HTMLElement, source: string, q: QuoteRef): boolean {
  if (typeof q.start === 'number' && typeof q.end === 'number' && q.end > q.start) {
    const range = mapSourceToRange(root, source, q.start, q.end)
    if (range) return reveal(root, range)
  }
  return flashText(root, q.text)
}

/** Bring one Range into view and flash it: both location paths share it (scrolling and painting should exist in one copy) */
function reveal(root: HTMLElement, range: Range): boolean {
  const win = root.ownerDocument.defaultView
  if (!win) return false
  const rect = range.getBoundingClientRect()
  const visible = rect.top >= 8 && rect.bottom <= win.innerHeight - 8
  if (!visible) range.startContainer.parentElement?.scrollIntoView({ block: 'center' })

  // scrollIntoView (non-smooth) completes synchronously; the next frame's rect is already the scrolled position
  // Host-realm frame/scheduler: frame-window timers are blocked inside sandboxed iframes
  const draw = () => drawFlash(root.ownerDocument, range)
  if (typeof window.requestAnimationFrame === 'function') window.requestAnimationFrame(draw)
  else window.setTimeout(draw, 16)
  return true
}

function drawFlash(doc: Document, range: Range): void {
  const raw = typeof range.getClientRects === 'function' ? Array.from(range.getClientRects()) : []
  const rects = raw.filter((r) => r.width > 0 && r.height > 0)
  if (!rects.length) {
    const r = range.getBoundingClientRect()
    if (r.width > 0 || r.height > 0) rects.push(r)
  }
  const layers = rects.map((r) => {
    const el = doc.createElement('div')
    el.className = FLASH_CLASS
    el.style.left = `${r.left - 3}px`
    el.style.top = `${r.top - 2}px`
    el.style.width = `${r.width + 6}px`
    el.style.height = `${r.height + 4}px`
    doc.body.appendChild(el)
    return el
  })
  if (!layers.length) return
  // Host timer: see reveal
  window.setTimeout(() => layers.forEach((el) => el.remove()), FLASH_MS)
}
