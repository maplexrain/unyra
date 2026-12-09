/**
 * 两套自动铺排（只在「没有存量坐标」或用户点自动排列时运行，不覆盖手拖坐标）。
 *
 * - folded：分层折叠。沿父子关系递归成块：单链（宿主文档 → 大纲）竖着落，
 *   兄弟块按目标宽高比折成 1–6 列；文档与它右侧的 PDF 会保持同一行。
 * - dense：纯密铺。按深度优先顺序把卡片装进最短列，列数自动选，优先塞满画布。
 *
 * 两套都只产出坐标；卡片尺寸与高度仍由 CardGraph.heightOf 统一给。
 */

import { cardWidthOf } from '../../../../learn/structure'
import type { CardGraph, CardNode } from './deriveCards'

/** 新铺排的间距：比旧层级铺排的 112px 列间空更紧，和布局原型一致 */
const GAP_X = 32
const GAP_Y = 36
/** 自动选列的目标宽高比（接近常见横屏画布的可用区域） */
const TARGET_ASPECT = 1.7

interface BlockEntry {
  node: CardNode
  x: number
  y: number
}

interface Block {
  width: number
  height: number
  /** 根节点在块内的 y：兄弟块比节点高时把节点居中，别把卡片顶到块外 */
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

/** 当前作用域的布局根。rootNodeId 缺失时，挑无父节点里子树最大的那个，避免整图挤成一列。 */
function rootsOf(graph: CardGraph): CardNode[] {
  const explicit = graph.layoutRootId ? graph.byUuid.get(graph.layoutRootId) : undefined
  const parentless = graph.cards.filter((card) => !card.parent)
  const ranked = parentless
    .slice()
    .sort((a, b) => {
      const rank = (card: CardNode) => (card.card.kind === 'project' ? 0 : 1)
      const byKind = rank(a) - rank(b)
      if (byKind !== 0) return byKind
      return subtreeSize(b) - subtreeSize(a)
    })
  if (explicit) return [explicit, ...ranked.filter((card) => card.card.uuid !== explicit.card.uuid)]
  if (ranked.length) return ranked
  // 全是环（理论上不会有）：至少别丢卡
  return graph.cards.length ? [graph.cards[0]] : []
}

/** 宿主文档 → 大纲 / 项目 → 大纲：竖着落，给后面的文档列腾出横向空间 */
function isSpinePair(parent: CardNode, child: CardNode): boolean {
  return child.card.kind === 'outline' && (parent.card.kind === 'doc' || parent.card.kind === 'project')
}

/** 在 1–6 列里选一个最接近目标宽高比的折法 */
function chooseColumns(blocks: readonly Block[], nodeWidth: number, nodeHeight: number): number {
  let bestK = 1
  let bestScore = Number.POSITIVE_INFINITY
  const maxK = Math.min(6, blocks.length)
  for (let k = 1; k <= maxK; k += 1) {
    const rows = Math.ceil(blocks.length / k)
    const colWidths = Array.from({ length: k }, () => 0)
    const rowHeights = Array.from({ length: rows }, () => 0)
    for (let i = 0; i < blocks.length; i += 1) {
      const col = i % k
      const row = Math.floor(i / k)
      colWidths[col] = Math.max(colWidths[col], blocks[i].width)
      rowHeights[row] = Math.max(rowHeights[row], blocks[i].height)
    }
    const clusterWidth = colWidths.reduce((sum, width) => sum + width, 0) + GAP_X * (k - 1)
    const clusterHeight = rowHeights.reduce((sum, height) => sum + height, 0) + GAP_Y * (rows - 1)
    const width = nodeWidth + GAP_X + clusterWidth
    const height = Math.max(nodeHeight, clusterHeight)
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
 * 递归成块。`skip` 是已经由别的根铺过的卡：不重复进块，也不把它们的子树重复算进来。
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

  if (childBlocks.length === 1 && isSpinePair(node, children[0])) {
    const child = childBlocks[0]
    const width = Math.max(nodeWidth, child.width)
    const childX = Math.round((width - child.width) / 2)
    // 子块里的节点未必在块顶（文档列比大纲高时它会被居中）。
    // 按「节点顶」对齐留白，而不是按「块顶」硬加一段，否则根上方的空白会叠成整行。
    const childY = Math.max(0, nodeHeight + GAP_Y - child.nodeY)
    return {
      width,
      height: Math.max(nodeHeight, childY + child.height),
      nodeY: 0,
      entries: [
        { node, x: 0, y: 0 },
        ...shiftEntries(child.entries, childX, childY),
      ],
    }
  }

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
  const rows = Math.ceil(childBlocks.length / columns)
  const colWidths = Array.from({ length: columns }, () => 0)
  const rowHeights = Array.from({ length: rows }, () => 0)
  for (let i = 0; i < childBlocks.length; i += 1) {
    const col = i % columns
    const row = Math.floor(i / columns)
    colWidths[col] = Math.max(colWidths[col], childBlocks[i].width)
    rowHeights[row] = Math.max(rowHeights[row], childBlocks[i].height)
  }
  const clusterWidth = colWidths.reduce((sum, width) => sum + width, 0) + GAP_X * (columns - 1)
  const clusterHeight = rowHeights.reduce((sum, height) => sum + height, 0) + GAP_Y * (rows - 1)
  const width = nodeWidth + GAP_X + clusterWidth
  const height = Math.max(nodeHeight, clusterHeight)
  const nodeY = Math.max(0, Math.round((height - nodeHeight) / 2))
  const clusterTop = Math.max(0, Math.round((height - clusterHeight) / 2))

  const entries: BlockEntry[] = [{ node, x: 0, y: nodeY }]
  for (let i = 0; i < childBlocks.length; i += 1) {
    const col = i % columns
    const row = Math.floor(i / columns)
    let x = nodeWidth + GAP_X
    for (let c = 0; c < col; c += 1) x += colWidths[c] + GAP_X
    let y = clusterTop
    for (let r = 0; r < row; r += 1) y += rowHeights[r] + GAP_Y
    const block = childBlocks[i]
    const rowOffset = Math.max(0, Math.round((rowHeights[row] - block.height) / 2))
    entries.push(...shiftEntries(block.entries, x, y + rowOffset))
  }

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

  // 没连进任何树的游离卡：每张自成一棵树，接在下面；不丢卡。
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

/** 深度优先的阅读顺序：父在前，子按树里的顺序紧随其后 */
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
    // 每列按这列里最宽的卡算宽度：文档/PDF 占 208，只有大纲那列会到 268。
    // 用全图最大宽统一算列距会白白丢掉一截横向空间，密铺就不密了。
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

/** 按指定方式铺一张图，返回每张卡的世界坐标 */
export function autoLayoutPositions(
  graph: CardGraph,
  mode: 'folded' | 'dense',
): Map<string, { x: number; y: number }> {
  return mode === 'dense' ? densePositions(graph) : foldedPositions(graph)
}
