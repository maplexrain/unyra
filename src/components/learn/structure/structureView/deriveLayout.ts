/**
 * Auto-layout entry: with no existing coordinates, lay out the whole graph by the chosen mode
 * (default layered folding / pure packing); with existing coordinates, use the old
 * 'depth-based column placement + avoid beside parent card' fill algorithm, finding slots only
 * for new cards.
 *
 * The geometry of the two new algorithms lives in layoutModes.ts: they apply only on
 * full-graph re-layout and do not unconditionally overwrite hand-dragged coordinates when
 * opening an old graph.
 */

import { COL_GAP, ROW_GAP, freeSpotNear, cardWidthOf, type CardPos, type HeightOf, type LayoutMode, type StructureMap } from '../../../../learn/structure'
import { autoLayoutPositions } from './layoutModes'
import type { CardView } from './viewModel'
import type { CardGraph, CardNode } from './deriveCards'

/** Depth slack: child at least one level deeper than parent */
function relaxDepths(graph: CardGraph): void {
  let changed = true
  let rounds = 0
  const maxRounds = graph.cards.length + 2
  while (changed && rounds < maxRounds) {
    changed = false
    rounds++
    for (const p of graph.cards) {
      for (const child of p.next) {
        const req = p.depth + 1
        if (child.depth < req) {
          child.depth = req
          changed = true
        }
      }
    }
  }
}

/** Existing coordinates take priority; missing ones are placed by the chosen auto-layout mode */
export function layoutCards(
  graph: CardGraph,
  saved: StructureMap | undefined,
  mode: LayoutMode = 'folded',
): { cards: CardView[]; heightOf: HeightOf } {
  const positions: Record<string, CardPos> = saved?.positions ?? {}
  const heightOf: HeightOf = (c) => graph.heightOf(c)

  // No card has stored coordinates → use the menu-selected auto layout (default layered folding).
  // Once at least one card is stored, keep 'existing coordinates first, fill the missing ones' to avoid a forced re-layout when opening an old graph.
  const hasSavedPosition = graph.cards.some((p) => positions[p.card.uuid])
  if (!hasSavedPosition) {
    const laid = autoLayoutPositions(graph, mode)
    const cards: CardView[] = graph.cards.map((p) => {
      const pos = laid.get(p.card.uuid) ?? { x: 0, y: 0 }
      return { ...p.card, x: pos.x, y: pos.y }
    })
    return { cards, heightOf }
  }

  relaxDepths(graph)

  const byUuid = graph.byUuid
  const cards: CardView[] = []
  const placed = new Map<string, CardView>()
  const place = (p: CardNode): void => {
    if (p.placed) return
    p.placed = true
    const savedPos = positions[p.card.uuid]
    const parentCard = p.parent ? placed.get(p.parent.card.uuid) : undefined
    let anchorY = p.targetAnchorY ?? (parentCard ? parentCard.y : 0)
    let card: CardView
    if (savedPos) {
      card = { ...p.card, x: savedPos.x, y: savedPos.y, ...(savedPos.note ? { note: savedPos.note } : {}) }
    } else {
      const spot = freeSpotNear(
        [...placed.values()],
        { x: p.depth * COL_GAP, y: anchorY },
        { width: cardWidthOf(p.card.kind), height: heightOf({ uuid: p.card.uuid, kind: p.card.kind }) },
        heightOf,
      )
      card = { ...p.card, x: spot.x, y: spot.y }
    }
    cards.push(card)
    placed.set(p.card.uuid, card)

    // Children distribute symmetrically around the parent card center
    const children = p.next.filter((c) => !c.placed)
    if (children.length) {
      const curH = heightOf({ uuid: card.uuid, kind: card.kind })
      let total = 0
      const heights: number[] = []
      for (const child of children) {
        const h = heightOf({ uuid: child.card.uuid, kind: child.card.kind })
        heights.push(h)
        total += h
      }
      total += (children.length - 1) * ROW_GAP
      let y = card.y + curH / 2 - total / 2
      for (let i = 0; i < children.length; i++) {
        children[i].targetAnchorY = y
        y += heights[i] + ROW_GAP
      }
    }
    for (const n of p.next) if (!n.placed) place(n)
  }

  const root = graph.layoutRootId ? byUuid.get(graph.layoutRootId) : undefined
  if (root) place(root)
  // Nodes not connected into the tree (orphan docs / widgets): fill in ascending depth, parent before children
  const rest = graph.cards.filter((p) => !p.placed)
  rest.sort((a, b) => a.depth - b.depth)
  for (const p of rest) if (!p.placed) place(p)
  return { cards, heightOf }
}
