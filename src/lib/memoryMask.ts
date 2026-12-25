import { chunkIntoPieces, memoryHash, memoryRandom, pickSpaced } from './memoryMode'

/**
 * **Pure-DOM masking pipeline** for memory mode (extracted from note/useMemoryMode): given a body
 * root and { percent, seed }, split text blocks into 2~4-word chunks via Intl.Segmenter, and cover a
 * random average of the chunks with 'even spread + seed jitter' — the mask itself is CSS
 * (.moji-mem-word: paper-colored background + transparent text; :hover reveals the original). It is
 * its own module so **unit tests can drive it directly**: invariants such as 'repeated adjustment
 * does not proliferate; full coverage on max' must be pinned by tests (two proliferation incidents).
 *
 * Four disciplines (each maps to a real failure):
 * 1. One DOM operation per text node: assemble 'bare text + mask span' in a Fragment then replaceWith
 *    the whole — surroundingContents chunk by chunk is tens of thousands of DOM surgeries on a big doc;
 * 2. TreeWalker **collect into an array before processing** — a lazy traversal that replaceWith and
 *    nextNode step by step will walk and slice the replacement landing in the tree again, proliferating
 *    the text;
 * 3. Coverage sampling (pickSpaced) on integer, non-overlapping cells — adjacent cells of a float step
 *    collide on the same index, wrapping the same chunk twice and repeating text in place; percent ≥ 100
 *    goes straight to full coverage, bypassing sampling;
 * 4. Per-block exception isolation (safe): any block throwing must not break the whole masking round
 *    or freeze the coverage in a partial state.
 */

/** Text blocks split at word level: paragraph / heading / list item / quote / table cell */
export const MEMORY_WORD_BLOCK_SELECTOR = 'p, h1, h2, h3, h4, h5, h6, li, blockquote, td, th, figcaption, dd, dt'
/** Elements skipped when splitting: masks do not land on links / code / chips / formulas / ruby annotations (interactive pieces and marks stay visible) */
export const MEMORY_SKIP_INSIDE = 'a, code, .katex, [data-token], sup, script, style'
/** Whole-block coverage: code blocks (word-splitting code is meaningless), masked whole by probability of the coverage range */
export const MEMORY_BLOCK_MASK_SELECTOR = 'pre'

/** Strip the previous word-level mask: spans restored to bare text + normalize, DOM back to its original shape */
export function unwrapMemoryMasks(body: HTMLElement): void {
  for (const span of Array.from(body.querySelectorAll('.moji-mem-word'))) {
    const parent = span.parentNode
    if (!parent) continue
    while (span.firstChild) parent.insertBefore(span.firstChild, span)
    span.remove()
    parent.normalize()
  }
}

export interface MemoryMaskOptions {
  /** Coverage range (%): 0 = mask no chunk, 100 = cover all chunks (straight through, bypassing sampling) */
  percent: number
  /** Random seed: decides the split and which chunks are covered; the same seed always yields the same result */
  seed: number
}

export function applyMemoryMasks(body: HTMLElement, opts: MemoryMaskOptions): void {
  // Self-contained teardown: whether or not the caller tore down first, the body is in original shape before masking — repeated apply cannot nest
  unwrapMemoryMasks(body)
  const { percent, seed } = opts
  let blockIdx = 0
  for (const block of Array.from(body.querySelectorAll<HTMLElement>(MEMORY_WORD_BLOCK_SELECTOR))) {
    // Nested blocks: only the outermost is handled (blockquote > p: the outer quote already split the inner paragraph along)
    if (block.closest('[data-memory-cover]')) continue
    if (block.parentElement?.closest(MEMORY_WORD_BLOCK_SELECTOR)) continue
    try {
      // Text node collection: skip elements and whitespace nodes masks should not land on; **collect into array before processing** (discipline 2)
      const walker = document.createTreeWalker(block, NodeFilter.SHOW_TEXT, {
        acceptNode(node: Node): number {
          const parent = node.parentElement
          if (!parent || parent.closest(MEMORY_SKIP_INSIDE)) return NodeFilter.FILTER_REJECT
          return node.nodeValue && node.nodeValue.trim() ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_REJECT
        },
      })
      const textNodes: Text[] = []
      for (let n = walker.nextNode(); n; n = walker.nextNode()) {
        textNodes.push(n as Text)
      }
      const rand = memoryRandom(memoryHash(seed, blockIdx))
      for (const textNode of textNodes) {
        const text = textNode.nodeValue ?? ''
        const pieces = chunkIntoPieces(text, rand)
        // Full coverage straight through: at 100% all chunks are covered, bypassing sampling — coverage completeness guaranteed by construction (discipline 3)
        const covered =
          percent >= 100
            ? pieces.map((_, i) => i)
            : pickSpaced(pieces.length, Math.round((pieces.length * percent) / 100), rand)
        // Performance discipline 1: assemble 'bare text + mask span' into the Fragment in ascending order, one replaceWith per text node
        const frag = document.createDocumentFragment()
        let cursor = 0
        for (const idx of covered) {
          const piece = pieces[idx]
          if (piece.start > cursor) {
            frag.appendChild(document.createTextNode(text.slice(cursor, piece.start)))
          }
          const span = document.createElement('span')
          span.className = 'moji-mem-word'
          span.textContent = text.slice(piece.start, piece.end)
          frag.appendChild(span)
          cursor = piece.end
        }
        if (cursor < text.length) frag.appendChild(document.createTextNode(text.slice(cursor)))
        textNode.replaceWith(frag)
      }
    } catch (err) {
      // Per-block exception isolation (discipline 4): one block's failure must not break the whole masking round midway
      console.warn('[memory-mode] Mask block skipped:', err)
    }
    blockIdx++
  }

  // Whole-block coverage: code blocks are masked whole by probability of the coverage range (word-splitting code is meaningless)
  for (const pre of Array.from(body.querySelectorAll<HTMLElement>(MEMORY_BLOCK_MASK_SELECTOR))) {
    if (pre.closest('[data-memory-cover]')) continue
    if (memoryRandom(memoryHash(seed, 0x7000 + blockIdx++))() < percent / 100) {
      pre.setAttribute('data-memory-cover', '')
    }
  }
}
