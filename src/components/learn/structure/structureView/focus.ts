import type { CanvasEdge, CardView } from './viewModel'

/**
 * 当前真正亮着的那条线。聚焦只认线的状态：
 * 指针压线 > 节点 hover（此时不该让选中线抢焦点）> 选中线。
 */
export function litEdgeOf(
  byId: ReadonlyMap<string, CardView>,
  hoverEdge: CanvasEdge | null,
  selectedEdge: CanvasEdge | null,
  nodeFocused: boolean,
): CanvasEdge | null {
  const visible = (edge: CanvasEdge): boolean => byId.has(edge.from) && byId.has(edge.to)
  if (hoverEdge && visible(hoverEdge)) return hoverEdge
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
