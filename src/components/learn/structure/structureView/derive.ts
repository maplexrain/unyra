/**
 * Pure-logic entry for the structure canvas: `deriveCanvas(store, goalId, saved)` → a directly
 * drawable graph.
 *
 * Since Phase 3A the whole derivation runs on the V4 engine: cards / edges come from
 * `storeToV4Slice(store)` (cached by store reference), card copy and height from
 * `getKindSpec(kind).canvas`; this file only orchestrates.
 */

import type { LearnStore } from '../../../../learn/types'
import { defaultHeight, layoutModeOf, type HeightOf, type LayoutMode, type StructureMap } from '../../../../learn/structure'
import type { CanvasView } from './viewModel'
import { buildCardGraph } from './deriveCards'
import { layoutCards } from './deriveLayout'

/**
 * Derive a drawable graph from the store. `saved` is just the coordinates the user dragged;
 * without a target it falls back to an empty graph (callers skip fitting the canvas accordingly).
 */
export function deriveCanvas(
  store: LearnStore,
  goalId: string,
  saved: StructureMap | undefined,
  layoutMode?: LayoutMode,
): CanvasView {
  const graph = buildCardGraph(store, goalId)
  if (!graph) return { cards: [], edges: [], heightOf: defaultHeight as HeightOf }
  const laid = layoutCards(graph, saved, layoutMode ?? layoutModeOf(saved))
  return { cards: laid.cards, edges: graph.edges, heightOf: laid.heightOf }
}
