/**
 * Chunking plan for teaching docs: split the whole HTML produced by renderNote by top-level blocks
 * into several chunks, so MarkdownView can mount the first chunk and fill in the rest during browser
 * idle time.
 *
 * This is not a virtual list: every node eventually enters the DOM; it only avoids laying out tens of
 * thousands of layout objects at once when a tab switches back from display:none. Chunks split only by
 * top-level node; tables, code blocks, lists, and such are not torn apart.
 */

export interface DocChunk {
  /** Top-level nodes of this chunk, in source order; moved straight into the body root on mount */
  nodes: Node[]
  /** Estimated height (px), used to hold the scrollbar before the chunk mounts */
  estimatedHeight: number
}

/** The first chunk is cut around one screen: on tab switch only this chunk lays out first, filling the viewport before the rest arrives */
const FIRST_CHUNK_HEIGHT = 960
/** Later chunks are larger, to cut the number of idle callbacks; each is still far smaller than the whole doc */
const NEXT_CHUNK_HEIGHT = 960
/** Per-chunk top-level node cap: avoids one chunk regressing to the old way when there are very long passages / many tables */
const MAX_NODES_PER_CHUNK = 48

/** Rough height of one body line (including the 1.8 line height) */
const LINE_HEIGHT = 25

function textHeight(text: string): number {
  const len = text.trim().length
  if (!len) return 0
  return 24 + Math.ceil(len / 52) * LINE_HEIGHT
}

function elementHeight(el: Element): number {
  const tag = el.tagName
  const text = el.textContent ?? ''
  if (/^H[1-6]$/.test(tag)) {
    return tag === 'H1' ? 64 : tag === 'H2' ? 52 : tag === 'H3' ? 44 : 36
  }
  if (tag === 'P') return textHeight(text)
  if (tag === 'PRE') {
    const lines = Math.max(1, (el.textContent ?? '').split('\n').length)
    return 44 + lines * 22
  }
  if (tag === 'TABLE') {
    const rows = el.querySelectorAll('tr').length
    return 44 + Math.max(1, rows) * 34
  }
  if (tag === 'UL' || tag === 'OL') {
    const items = el.querySelectorAll(':scope > li').length
    return 12 + Math.max(1, items) * 28
  }
  if (tag === 'BLOCKQUOTE') return 28 + textHeight(text)
  if (tag === 'HR') return 24
  if (tag === 'IMG' || tag === 'VIDEO' || tag === 'IFRAME' || tag === 'SVG') return 320
  if (tag === 'FIGURE') return 340
  if (tag === 'DIV' || tag === 'SECTION' || tag === 'ARTICLE') {
    // Fences/cards vary widely in height: give a conservative estimate by text amount, so the scrollbar is not badly too short
    return Math.max(60, 48 + Math.ceil(text.trim().length / 60) * LINE_HEIGHT)
  }
  return Math.max(24, textHeight(text))
}

function estimateNodeHeight(node: Node): number {
  if (node.nodeType === Node.TEXT_NODE) return textHeight(node.textContent ?? '')
  if (node.nodeType !== Node.ELEMENT_NODE) return 0
  return elementHeight(node as Element)
}

/**
 * Split HTML into chunks grouped by top-level nodes.
 *
 * Parse with `<template>` instead of regex on strings: tags, entities, and table structure must be
 * preserved verbatim; one extra parse beats cutting the body apart. Chunk nodes stay in a
 * DocumentFragment until mounted, so no layout is triggered.
 */
export function planDocChunks(html: string, doc: Document): DocChunk[] {
  if (!html.trim()) return []
  const template = doc.createElement('template')
  template.innerHTML = html
  const nodes = Array.from(template.content.childNodes)
  if (!nodes.length) return []

  const chunks: DocChunk[] = []
  let current: Node[] = []
  let currentHeight = 0
  let target = FIRST_CHUNK_HEIGHT

  const flush = () => {
    if (!current.length) return
    chunks.push({ nodes: current, estimatedHeight: Math.max(1, Math.round(currentHeight)) })
    current = []
    currentHeight = 0
    target = NEXT_CHUNK_HEIGHT
  }

  for (const node of nodes) {
    const height = estimateNodeHeight(node)
    // Blank text nodes ride with the previous chunk; a chunk switch is allowed only when there is content
    if (current.length && height > 0 && (currentHeight >= target || current.length >= MAX_NODES_PER_CHUNK)) {
      flush()
    }
    current.push(node)
    currentHeight += height
  }
  flush()
  return chunks
}

export function totalEstimatedHeight(chunks: DocChunk[]): number {
  return chunks.reduce((sum, chunk) => sum + chunk.estimatedHeight, 0)
}
