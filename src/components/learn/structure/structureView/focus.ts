import type { CanvasEdge, CardView } from './viewModel'

/**
 * The line currently truly active. Focus resolution only considers line state:
 * pointer over a line > node hover (the selected line should not steal focus here) >
 * selected line.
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
 * The 'upstream/downstream closure' when the mouse focuses a topology node / edge.
 *
 * Node focus = itself + all ancestors + all descendants;
 * edge focus = start's ancestors + end's descendants + both endpoints, to avoid lighting
 * up sibling branches on the same level.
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
