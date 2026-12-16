/**
 * Pure logic for the chat input (contenteditable): inline expansion of `#[{…}]` and
 * 'editor area → send text'.
 *
 * The input moved from textarea to contenteditable to hold chips: a chip is one whole
 * (contenteditable=false; deleting removes it whole), while what's sent to the model
 * is still plain text — the chip expands to the registered `#[{…}]` token (syntax and
 * appearance in lib/chipSyntax). Serialization is a pure function pinned in unit tests
 * (tests/composerDoc.test.ts).
 */

import { buildChipHtml, splitChips } from './chipSyntax'

/** Marker attribute for tab chips: serializeEditable recognizes it; every other element is recursed as ordinary content */
const CHIP_ATTR = 'data-moji-doc-chip'

/**
 * Editor area content → send text. Text and line breaks (<br> and block elements) are
 * taken as-is; chips expand to the registered `#[{…}]` token — what the model sees is
 * the reference syntax in the system prompt. Only shapes this module inserted itself
 * are recognized (text, <br>, chips, div/p flattened from paste); no generic HTML
 * re-parser is needed.
 */
export function serializeEditable(root: Element): string {
  let out = ''
  const walk = (node: Node): void => {
    if (node.nodeType === Node.TEXT_NODE) {
      out += node.nodeValue ?? ''
      return
    }
    if (node.nodeType !== Node.ELEMENT_NODE) return
    const el = node as Element
    if (el.hasAttribute(CHIP_ATTR)) {
      out += el.getAttribute('data-token') ?? ''
      return
    }
    if (el.tagName === 'BR') {
      out += '\n'
      return
    }
    // Paste or drop may bring block shells: count line breaks as-is, collect content recursively
    if ((el.tagName === 'DIV' || el.tagName === 'P') && out && !out.endsWith('\n')) out += '\n'
    for (const child of Array.from(el.childNodes)) walk(child)
  }
  for (const child of Array.from(root.childNodes)) walk(child)
  return out
}

/**
 * Replace a complete typed / pasted `#[{…}]` in place with a chip element (unparseable
 * ones stay text).
 *
 * Programmatic DOM changes don't fire input events; the caller (onEdit) syncs the
 * mirror itself after editing, so no reentrancy. Don't call during IME composition:
 * the composing string isn't finalized yet, and scanning/replacing would break the
 * input method.
 */
export function expandChipTokens(root: HTMLElement): void {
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
}

/**
 * 'Live writer' for voice input: the text of this segment is repeatedly **replaced
 * wholesale** as recognition results arrive.
 *
 * Why not append a segment each time: segment-wise recognition returns the **full
 * text of this segment so far** each time, and later results still revise earlier words
 * ("这个" → "这一句"). So remember which text node this segment first landed in,
 * the starting character offset, and what was last written; afterward only those
 * characters are replaced. If the user manually edited the segment (node content no
 * longer matches), give up replacing and start a new segment — split into two rather
 * than overwrite what the user wrote.
 */
export interface VoiceTyping {
  /** Replace the same segment's previous text with this segment's **full text** */
  update(text: string): void
  /** This segment is finalized: the next update starts a new segment at the cursor */
  commit(): void
}

export function beginVoiceTyping(el: HTMLElement): VoiceTyping {
  /** Which text node this segment lands in, the starting character offset, and the last full text written */
  let node: Text | null = null
  let from = 0
  let last = ''

  const selection = () => window.getSelection()

  /** First time: insert at the cursor (append to the end if the selection isn't in the editor area) and remember the landing point */
  const insert = (text: string): void => {
    el.focus()
    const sel = selection()
    const inside = sel !== null && sel.rangeCount > 0 && el.contains(sel.getRangeAt(0).startContainer)
    const range = inside && sel ? sel.getRangeAt(0) : document.createRange()
    if (!inside) {
      // No selection in the editor area: append at the **end** to continue writing (not clearing the whole block!)
      range.selectNodeContents(el)
      range.collapse(false)
    }
    range.deleteContents()
    const n = document.createTextNode(text)
    range.insertNode(n)
    range.setStartAfter(n)
    range.collapse(true)
    if (sel) {
      sel.removeAllRanges()
      sel.addRange(range)
    }
    node = n
    from = 0
    last = text
    el.dispatchEvent(new Event('input', { bubbles: true }))
  }

  /** When the cursor is already inside this segment (collapsed on the node), follow the segment end */
  const caretToEnd = (n: Text): void => {
    const sel = selection()
    if (!sel || sel.rangeCount === 0 || !sel.isCollapsed || sel.anchorNode !== n) return
    const range = document.createRange()
    range.setStart(n, n.data.length)
    range.collapse(true)
    sel.removeAllRanges()
    sel.addRange(range)
  }

  return {
    update(text: string): void {
      if (!text) return
      const n = node
      const intact =
        n !== null && n.isConnected && el.contains(n) && n.data.slice(from, from + last.length) === last
      if (!n || !intact) {
        insert(text)
        return
      }
      if (text === last) return
      n.replaceData(from, last.length, text)
      last = text
      caretToEnd(n)
      el.dispatchEvent(new Event('input', { bubbles: true }))
    },
    commit(): void {
      node = null
      from = 0
      last = ''
    },
  }
}

/** Push the cursor to the editor area end and focus: the 'continue writing' spot — Ctrl+Q focus and drag-into-tab both land here */
export function placeCaretEnd(el: HTMLElement): void {
  el.focus()
  const range = document.createRange()
  range.selectNodeContents(el)
  range.collapse(false)
  const sel = window.getSelection()
  sel?.removeAllRanges()
  sel?.addRange(range)
}

/** Whether the cursor sits at the very end of the whole edited content (ghost completion appears only at the end) */
export function caretAtEnd(el: HTMLElement): boolean {
  const sel = window.getSelection()
  const anchor = sel?.anchorNode
  if (!sel || sel.rangeCount === 0 || !sel.isCollapsed || !anchor || !el.contains(anchor)) return false
  const probe = document.createRange()
  probe.selectNodeContents(el)
  try {
    probe.setEnd(anchor, sel.anchorOffset)
  } catch {
    return false
  }
  return probe.toString().length === 0
}
