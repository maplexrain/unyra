/**
 * Two auto-layouts (run only when there are no existing coordinates or the user clicks auto-arrange;
 * they do not overwrite hand-dragged coordinates).
 *
 * - folded: layered folding. Recurse into blocks along parent-child: single chains (host doc →
 *   outline) stack vertically; sibling blocks fold into 1–6 columns by target aspect ratio; the
 *   document and its PDF on the right stay on the same row.
 * - dense: pure packing. Pack cards into the shortest column in depth-first order; column count
 *   adapts, prioritizing filling the canvas.
 *
 * Both produce coordinates only; card size and height are still given by CardGraph.heightOf.
 */

import { cardWidthOf } from '../../../../learn/structure'
import type { CardGraph, CardNode } from './deriveCards'

/** Spacing for the new layout: tighter than the old hierarchical 112px column gap, matching the layout prototype. */
const GAP_X = 32
const GAP_Y = 36
/** Target aspect ratio for auto column selection (close to the available area of a common landscape canvas). */
const TARGET_ASPECT = 1.7
/**
 * Vertical offset by which adjacent columns shift apart when folded into multiple columns.
 *
 * If every column starts on the same baseline, rows in left and right columns line up horizontally;
 * when reading, 'the next row of the left card / the right card' is easily mistaken for
 * parent-child. After shifting by about half a card, rows across columns no longer pair up, and
 * sibling relations are not read as hierarchy.
 */
const COLUMN_STAGGER_Y = 72
/** Shift a little more from the 3rd column on, so odd/even columns do not form a new aligned rhythm. */
const COLUMN_STAGGER_STEP = 24

interface BlockEntry {
  node: CardNode
  x: number
  y: number
}

interface Block {
  width: number
  height: number
  /** Root node y inside the block: when sibling blocks are taller than the node, center the node so the card is not pushed outside the block. */
  nodeY: number
  entries: BlockEntry[]
}

function sizeOf(graph: CardGraph, node: CardNode): { width: number; height: number } {
  return {
    width: cardWidthOf(node.card.kind),
    height: graph.heightOf({ uuid: node.card.uuid, kind: node.card.kind }),
  }
}

function shiftEntries(entries: readonly BlockEntry[], dx: number, dy: number): BlockEntry[] {
  return entries.map((entry) => ({ node: entry.node, x: entry.x + dx, y: entry.y + dy }))
}

function subtreeSize(node: CardNode, seen = new Set<string>()): number {
  if (seen.has(node.card.uuid)) return 0
  seen.add(node.card.uuid)
  let total = 1
  for (const child of node.next) {
    if (child.parent === node) total += subtreeSize(child, seen)
  }
  return total
}

/** The layout root of the current graph. When rootNodeId is missing, pick the parentless node with the largest subtree, so the graph does not squeeze into one column. */
function rootsOf(graph: CardGraph): CardNode[] {
  const explicit = graph.layoutRootId ? graph.byUuid.get(graph.layoutRootId) : undefined
  const parentless = graph.cards.filter((card) => !card.parent)
  const ranked = parentless
    .slice()
    .sort((a, b) => {
      const rank = (card: CardNode) => (card.card.kind === 'directory' ? 0 : 1)
      const byKind = rank(a) - rank(b)
      if (byKind !== 0) return byKind
      return subtreeSize(b) - subtreeSize(a)
    })
  if (explicit) return [explicit, ...ranked.filter((card) => card.card.uuid !== explicit.card.uuid)]
  if (ranked.length) return ranked
  // All cycles (theoretically impossible): at least do not lose cards.
  return graph.cards.length ? [graph.cards[0]] : []
}

/** Per-column vertical start offset: 0 / 72 / 24 / 96 / 48 / 120…… adjacent columns do not land on the same baseline. */
function columnStagger(column: number): number {
  return (column % 2) * COLUMN_STAGGER_Y + Math.floor(column / 2) * COLUMN_STAGGER_STEP
}

interface ColumnLayout {
  width: number
  height: number
  /** Relative to the column group's top-left; y already includes that column's offset. */
  entries: BlockEntry[]
}

/**
 * Pack sibling blocks into the given number of columns, column-first. Each column stacks downward
 * independently; they no longer share one `rowHeights` group — shared row heights force columns
 * into alignment, which is exactly where siblings get mistaken for parent-child.
 */
function layoutChildColumns(blocks: readonly Block[], columns: number): ColumnLayout {
  const rows = Math.ceil(blocks.length / columns)
  // When 5 blocks fold into 2 rows only 3 columns are used; do not leave a column gap for a 4th.
  const usedColumns = Math.max(1, Math.ceil(blocks.length / rows))
  const columnWidths = Array.from({ length: usedColumns }, () => 0)
  const columnBlocks: Block[][] = Array.from({ length: usedColumns }, () => [])

  for (let i = 0; i < blocks.length; i += 1) {
    // Column-first: fill the first column before moving to the next (reading order top-down, left-to-right).
    const col = Math.floor(i / rows)
    const block = blocks[i]
    columnBlocks[col].push(block)
    columnWidths[col] = Math.max(columnWidths[col], block.width)
  }

  const entries: BlockEntry[] = []
  let x = 0
  let height = 0
  for (let col = 0; col < usedColumns; col += 1) {
    const offset = columnStagger(col)
    let y = offset
    for (const block of columnBlocks[col]) {
      entries.push(...shiftEntries(block.entries, x, y))
      y += block.height + GAP_Y
    }
    // No GAP_Y after the last block; offset itself is already counted in this column's start.
    height = Math.max(height, y - GAP_Y)
    x += columnWidths[col] + GAP_X
  }

  return {
    width: x - GAP_X,
    height: Math.max(0, height),
    entries,
  }
}

/** Pick the fold in 1–6 columns closest to the target aspect ratio. */
function chooseColumns(blocks: readonly Block[], nodeWidth: number, nodeHeight: number): number {
  let bestK = 1
  let bestScore = Number.POSITIVE_INFINITY
  const maxK = Math.min(6, blocks.length)
  for (let k = 1; k <= maxK; k += 1) {
    // The column-first count only affects column split; actual row height is decided by each column's own stacking result.
    const layout = layoutChildColumns(blocks, k)
    const width = nodeWidth + GAP_X + layout.width
    const height = Math.max(nodeHeight, layout.height)
    const ratio = width / Math.max(1, height)
    const score = Math.abs(Math.log(ratio / TARGET_ASPECT))
    if (score < bestScore - 1e-9) {
      bestScore = score
      bestK = k
    }
  }
  return bestK
}

/**
 * Recurse into blocks. `skip` is cards already laid out by another root: do not re-enter them into a
 * block, and do not count their subtrees twice.
 */
function makeBlock(graph: CardGraph, node: CardNode, seen: Set<string>, skip: ReadonlySet<string>): Block {
  const { width: nodeWidth, height: nodeHeight } = sizeOf(graph, node)
  const nextSeen = new Set(seen)
  nextSeen.add(node.card.uuid)
  const children = node.next.filter(
    (child) =>
      child.parent === node &&
      !nextSeen.has(child.card.uuid) &&
      !skip.has(child.card.uuid),
  )

  if (!children.length) {
    return {
      width: nodeWidth,
      height: nodeHeight,
      nodeY: 0,
      entries: [{ node, x: 0, y: 0 }],
    }
  }

  const childBlocks = children.map((child) => makeBlock(graph, child, nextSeen, skip))

  if (childBlocks.length === 1) {
    const child = childBlocks[0]
    const height = Math.max(nodeHeight, child.height)
    return {
      width: nodeWidth + GAP_X + child.width,
      height,
      nodeY: 0,
      entries: [
        { node, x: 0, y: 0 },
        ...shiftEntries(child.entries, nodeWidth + GAP_X, Math.max(0, Math.round((height - child.height) / 2))),
      ],
    }
  }

  const columns = chooseColumns(childBlocks, nodeWidth, nodeHeight)
  const layout = layoutChildColumns(childBlocks, columns)
  const width = nodeWidth + GAP_X + layout.width
  const height = Math.max(nodeHeight, layout.height)
  const nodeY = Math.max(0, Math.round((height - nodeHeight) / 2))
  const clusterTop = Math.max(0, Math.round((height - layout.height) / 2))

  const entries: BlockEntry[] = [{ node, x: 0, y: nodeY }]
  entries.push(...shiftEntries(layout.entries, nodeWidth + GAP_X, clusterTop))

  return { width, height, nodeY, entries }
}

function foldedPositions(graph: CardGraph): Map<string, { x: number; y: number }> {
  const positions = new Map<string, { x: number; y: number }>()
  const covered = new Set<string>()
  const roots = rootsOf(graph)

  let cursorY = 0
  for (const root of roots) {
    if (covered.has(root.card.uuid)) continue
    const block = makeBlock(graph, root, new Set(), covered)
    for (const entry of block.entries) {
      positions.set(entry.node.card.uuid, {
        x: Math.round(entry.x),
        y: Math.round(cursorY + entry.y),
      })
      covered.add(entry.node.card.uuid)
    }
    cursorY += block.height + GAP_Y
  }

  // Loose cards not connected to any tree: each forms its own tree, attached below; no card lost.
  for (const card of graph.cards) {
    if (covered.has(card.card.uuid)) continue
    const block = makeBlock(graph, card, new Set(), covered)
    for (const entry of block.entries) {
      positions.set(entry.node.card.uuid, {
        x: Math.round(entry.x),
        y: Math.round(cursorY + entry.y),
      })
      covered.add(entry.node.card.uuid)
    }
    cursorY += block.height + GAP_Y
  }

  return positions
}

/** Depth-first reading order: parent first, children follow in tree order. */
function dfsOrder(graph: CardGraph): CardNode[] {
  const out: CardNode[] = []
  const seen = new Set<string>()
  const visit = (node: CardNode) => {
    if (seen.has(node.card.uuid)) return
    seen.add(node.card.uuid)
    out.push(node)
    for (const child of node.next) {
      if (child.parent === node) visit(child)
    }
  }
  for (const root of rootsOf(graph)) visit(root)
  for (const card of graph.cards) visit(card)
  return out
}

function densePositions(graph: CardGraph): Map<string, { x: number; y: number }> {
  const positions = new Map<string, { x: number; y: number }>()
  const cards = dfsOrder(graph)
  if (!cards.length) return positions

  const heights = cards.map((card) => graph.heightOf({ uuid: card.card.uuid, kind: card.card.kind }))
  let bestK = 1
  let bestScore = Number.POSITIVE_INFINITY
  let bestColumns: CardNode[][] = [cards]
  let bestWidths: number[] = [Math.max(...cards.map((card) => cardWidthOf(card.card.kind)))]

  const maxK = Math.min(7, cards.length)
  for (let k = 1; k <= maxK; k += 1) {
    const columns: CardNode[][] = Array.from({ length: k }, () => [])
    const columnHeights = Array.from({ length: k }, () => 0)
    for (let i = 0; i < cards.length; i += 1) {
      let target = 0
      for (let c = 1; c < k; c += 1) {
        if (columnHeights[c] < columnHeights[target]) target = c
      }
      columns[target].push(cards[i])
      columnHeights[target] += heights[i] + GAP_Y
    }
    // Each column's width follows its widest card: docs/PDF take 208, only the outline column reaches 268.
    // Using the graph's widest width for all column gaps wastes a slice of horizontal space, and packing stops being dense.
    const columnWidths = columns.map((column) =>
      column.length ? Math.max(...column.map((card) => cardWidthOf(card.card.kind))) : 0,
    )
    const width = columnWidths.reduce((sum, columnWidth) => sum + columnWidth, 0) + GAP_X * (k - 1)
    const height = Math.max(...columnHeights) - GAP_Y
    const ratio = width / Math.max(1, height)
    const score = Math.abs(Math.log(ratio / TARGET_ASPECT))
    if (score < bestScore - 1e-9) {
      bestScore = score
      bestK = k
      bestColumns = columns
      bestWidths = columnWidths
    }
  }

  let columnX = 0
  for (let c = 0; c < bestK; c += 1) {
    let y = 0
    for (const card of bestColumns[c]) {
      positions.set(card.card.uuid, { x: columnX, y: Math.round(y) })
      y += graph.heightOf({ uuid: card.card.uuid, kind: card.card.kind }) + GAP_Y
    }
    columnX += bestWidths[c] + GAP_X
  }
  return positions
}

/** Lay out one graph in the given mode; return each card's world coordinates. */
export function autoLayoutPositions(
  graph: CardGraph,
  mode: 'folded' | 'dense',
): Map<string, { x: number; y: number }> {
  return mode === 'dense' ? densePositions(graph) : foldedPositions(graph)
}
