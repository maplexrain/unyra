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
/**
 * 多列折叠时，相邻列整体错开的纵向距离。
 *
 * 如果每列都从同一条基线开始，左右两列的行会水平对齐；读图时很容易把
 * 「左边那张的下一行 / 右边那张」误认成父子。错开半张卡左右的距离后，
 * 列与列之间的行不再成对，兄弟关系不会被看成上下级。
 */
const COLUMN_STAGGER_Y = 72
/** 第 3 列起再错开一点，避免奇偶两列又形成新的对齐节奏 */
const COLUMN_STAGGER_STEP = 24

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

/** 当前图的布局根。rootNodeId 缺失时，挑无父节点里子树最大的那个，避免整图挤成一列。 */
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
  // 全是环（理论上不会有）：至少别丢卡
  return graph.cards.length ? [graph.cards[0]] : []
}

/** 每列错开的纵向起点：0 / 72 / 24 / 96 / 48 / 120……相邻列不会落在同一条基线 */
function columnStagger(column: number): number {
  return (column % 2) * COLUMN_STAGGER_Y + Math.floor(column / 2) * COLUMN_STAGGER_STEP
}

interface ColumnLayout {
  width: number
  height: number
  /** 相对列组左上角；y 已包含该列的错开量 */
  entries: BlockEntry[]
}

/**
 * 把兄弟块按「列优先」装进指定列数。每列独立向下堆叠，不再让所有列共用
 * 同一组 `rowHeights`——共用行高会把不同列强行对齐，正是兄弟误认成父子的来源。
 */
function layoutChildColumns(blocks: readonly Block[], columns: number): ColumnLayout {
  const rows = Math.ceil(blocks.length / columns)
  // 5 个块按 2 行折时只会用 3 列，不能为第 4 列白留一条列距
  const usedColumns = Math.max(1, Math.ceil(blocks.length / rows))
  const columnWidths = Array.from({ length: usedColumns }, () => 0)
  const columnBlocks: Block[][] = Array.from({ length: usedColumns }, () => [])

  for (let i = 0; i < blocks.length; i += 1) {
    // 列优先：先把第一列填满，再换下一列（阅读顺序自上而下、自左而右）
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
    // 最后一个块后面不留 GAP_Y；offset 本身已经算进这一列的起点
    height = Math.max(height, y - GAP_Y)
    x += columnWidths[col] + GAP_X
  }

  return {
    width: x - GAP_X,
    height: Math.max(0, height),
    entries,
  }
}

/** 在 1–6 列里选一个最接近目标宽高比的折法 */
function chooseColumns(blocks: readonly Block[], nodeWidth: number, nodeHeight: number): number {
  let bestK = 1
  let bestScore = Number.POSITIVE_INFINITY
  const maxK = Math.min(6, blocks.length)
  for (let k = 1; k <= maxK; k += 1) {
    // 列优先的列数只影响分列；真正的行高由每列自己的堆叠结果决定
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
