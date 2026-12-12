import type { CanvasEdge, CardView } from './viewModel'

/** 大纲目标项 hover 的引用：用 parent + key 找到它对应的那条子文档边。 */
export interface SlotHover {
  parentId: string
  key: string
}

/** 与 CanvasEdges 的 `slotKey` 口径一致：显式 slot 优先，否则按 childId 回查目标项。 */
export function slotEdgeOf(
  edges: readonly CanvasEdge[],
  byId: ReadonlyMap<string, CardView>,
  hoverSlot: SlotHover | null,
): CanvasEdge | null {
  if (!hoverSlot) return null
  const from = byId.get(hoverSlot.parentId)
  if (!from) return null
  return (
    edges.find((edge) => {
      if (edge.from !== hoverSlot.parentId || !byId.has(edge.to)) return false
      const key = edge.slot ?? from.slots?.find((s) => s.childId === edge.to)?.key ?? null
      return key === hoverSlot.key
    }) ?? null
  )
}

/**
 * 当前真正亮着的那条线。聚焦只认线的状态，不单独认大纲目标项：
 * 指针压线 > 大纲目标项对应的发光线 > 节点 hover（此时不该让选中线抢焦点）> 选中线。
 */
export function litEdgeOf(
  edges: readonly CanvasEdge[],
  byId: ReadonlyMap<string, CardView>,
  hoverEdge: CanvasEdge | null,
  selectedEdge: CanvasEdge | null,
  hoverSlot: SlotHover | null,
  nodeFocused: boolean,
): CanvasEdge | null {
  const visible = (edge: CanvasEdge): boolean => byId.has(edge.from) && byId.has(edge.to)
  if (hoverEdge && visible(hoverEdge)) return hoverEdge
  const slotEdge = slotEdgeOf(edges, byId, hoverSlot)
  if (slotEdge) return slotEdge
  if (nodeFocused) return null
  return selectedEdge && visible(selectedEdge) ? selectedEdge : null
}

/**
 * 鼠标聚焦拓扑节点 / 连线时的「上下游闭包」。
 *
 * 节点聚焦 = 它自己 + 所有祖先 + 所有后代；
 * 连线聚焦 = 起点的祖先 + 终点的后代 + 两端，避免把同层兄弟分支也带亮。
 */
export function relatedNodeIds(
  edges: readonly { from: string; to: string }[],
  nodeId: string | null,
  edge: { from: string; to: string } | null,
): Set<string> | null {
  if (!nodeId && !edge) return null

  const upstream = new Map<string, string[]>()
  const downstream = new Map<string, string[]>()
  for (const e of edges) {
    const out = downstream.get(e.from)
    if (out) out.push(e.to)
    else downstream.set(e.from, [e.to])
    const incoming = upstream.get(e.to)
    if (incoming) incoming.push(e.from)
    else upstream.set(e.to, [e.from])
  }

  const collect = (start: string, adjacency: Map<string, string[]>, out: Set<string>): void => {
    const seen = new Set([start])
    const queue = [start]
    while (queue.length > 0) {
      const current = queue.pop()!
      for (const next of adjacency.get(current) ?? []) {
        if (seen.has(next)) continue
        seen.add(next)
        out.add(next)
        queue.push(next)
      }
    }
  }

  if (nodeId) {
    const out = new Set([nodeId])
    collect(nodeId, upstream, out)
    collect(nodeId, downstream, out)
    return out
  }

  const out = new Set([edge!.from, edge!.to])
  collect(edge!.from, upstream, out)
  collect(edge!.to, downstream, out)
  return out
}
