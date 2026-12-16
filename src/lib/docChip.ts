/**
 * The **wiring layer** for chip references: who opens a chip reference, where the input box is, how
 * the message list attaches hydrate — all aligned here. chipSyntax owns only syntax and appearance;
 * this layer owns 'who registers where'.
 *
 * Three registries:
 * - **opener** (registered when LearnWorkspace mounts): click a chip → open the corresponding tab /
 *   exam window. The message list, input box, and body hydrate only know this, not the store.
 * - **drop target** (registered when the input box mounts): a tab/explorer item dropped onto the input
 *   card becomes a chip. Pointer drag (the tab's own path) and HTML5 drop (the explorer's path)
 *   converge here: the former hits via docChipDrop, the latter forwards via docChipReceive.
 * - **hydrate** (message-list body): swap the `#[{…}]` text rendered from Markdown for chip
 *   elements; clicks go through the opener (one delegation hung on the body root).
 */

import {
  buildChipHtml,
  chipJson,
  parseChipJson,
  splitChips,
  type ChipPayload,
} from './chipSyntax'

export type { ChipPayload } from './chipSyntax'

/* ---------- opener: open on click ---------- */

let opener: ((p: ChipPayload) => void) | null = null

/** Registered when the host (LearnWorkspace) mounts; pass null to unregister */
export function setChipOpener(fn: ((p: ChipPayload) => void) | null): void {
  opener = fn
}

/** Open a chip reference (tab / exam window); silent if nothing is registered or it cannot open */
export function openChipRef(p: ChipPayload): void {
  opener?.(p)
}

/* ---------- Drop target: drop into the input box ---------- */

interface DocChipTarget {
  /** Element used for hit testing (input card) */
  el: HTMLElement
  /** Hover highlight toggle (when the value is unchanged the caller's setState naturally bails; pointer held down does not re-render every frame) */
  hover: (on: boolean) => void
  /** Drop accepted: turn this item into a chip in the input box */
  receive: (p: ChipPayload) => void
}

let target: DocChipTarget | null = null

/** Registered when the input box mounts; pass null to unregister (not registered in sub-session mode — its input box is read-only) */
export function registerDocChipTarget(t: DocChipTarget | null): void {
  if (target && target !== t) target.hover(false)
  target = t
}

/** While dragging: whether the pointer is over the input box (also maintains hover highlight). x<0 forces it off */
export function docChipHover(x: number, y: number): void {
  if (!target) return
  target.hover(x >= 0 && hits(x, y))
}

/** Drop (pointer-drag path): if the target is the input box, hand it over; returns whether it was accepted */
export function docChipDrop(x: number, y: number, p: ChipPayload): boolean {
  if (!target || !hits(x, y)) return false
  target.hover(false)
  target.receive(p)
  return true
}

/** HTML5 drop path (explorer/external drop, called in the drop event): returns true if someone accepted it */
export function docChipReceive(p: ChipPayload): boolean {
  if (!target) return false
  target.hover(false)
  target.receive(p)
  return true
}

function hits(x: number, y: number): boolean {
  const r = target!.el.getBoundingClientRect()
  return x >= r.left && x <= r.right && y >= r.top && y <= r.bottom
}

/* ---------- hydrate: #[{…}] in message body → chip ---------- */

/**
 * Scan text nodes under root, swap parseable `#[{…}]` for chip elements; returns an undo function.
 *
 * Clicks use **delegation** on root: chips are freshly created elements; hanging a listener on each
 * would be missed on every hydrate, so one listener on the root suffices (same discipline as
 * staticView's data-static-ref). After React rewrites the body (html changed) the whole subtree is
 * new; rescan, and old elements disappear with the subtree naturally.
 */
export function hydrateChipTokens(root: HTMLElement): () => void {
  const onClick = (e: Event): void => {
    const t = e.target
    if (!(t instanceof Element)) return
    const el = t.closest('[data-moji-doc-chip]')
    if (!el || !root.contains(el)) return
    e.preventDefault()
    e.stopPropagation()
    const payload = parseChipJson(el.getAttribute('data-chip') ?? '')
    if (payload) opener?.(payload)
  }
  root.addEventListener('click', onClick)

  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
  const hits: Text[] = []
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (node.nodeValue && node.nodeValue.includes('#[')) hits.push(node as Text)
  }
  for (const node of hits) {
    const segments = splitChips(node.nodeValue ?? '')
    if (!segments.some((s) => s.kind === 'chip')) continue
    const frag = document.createDocumentFragment()
    for (const seg of segments) {
      if (seg.kind === 'text') {
        frag.appendChild(document.createTextNode(seg.text))
        continue
      }
      const holder = document.createElement('template')
      holder.innerHTML = buildChipHtml(seg.payload)
      frag.appendChild(holder.content)
    }
    node.replaceWith(frag)
  }

  return () => root.removeEventListener('click', onClick)
}

/** data-chip attribute → payload (click handling shares this one parsing path) */
export function payloadOfChipAttr(raw: string | null): ChipPayload | null {
  return raw ? parseChipJson(raw) : null
}

/** Stable JSON for dataTransfer / logs (the outbound form of chipJson) */
export { chipJson }
