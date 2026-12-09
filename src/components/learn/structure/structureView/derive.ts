/**
 * 结构画布的纯逻辑入口：`deriveCanvas(store, goalId, saved)` → 能直接画的图。
 *
 * Phase 3A 起整条派生走 V4 引擎：卡片 / 连线来自 `storeToV4Slice(store)`（按 store
 * 引用缓存），卡面文案与高度来自 `getKindSpec(kind).canvas`，本文件只做编排。
 */

import type { LearnStore } from '../../../../learn/types'
import { defaultHeight, layoutModeOf, type HeightOf, type LayoutMode, type StructureMap } from '../../../../learn/structure'
import type { CanvasView } from './viewModel'
import { buildCardGraph } from './deriveCards'
import { layoutCards } from './deriveLayout'

/**
 * 从 store 派生一张能画的图。`saved` 只是「用户拖过的坐标」；
 * 没有目标时回空图（调用方据此不做适应画布）。
 */
export function deriveCanvas(
  store: LearnStore,
  goalId: string,
  saved: StructureMap | undefined,
  scopeOwnerId?: string | null,
  layoutMode?: LayoutMode,
): CanvasView {
  const graph = buildCardGraph(store, goalId, scopeOwnerId)
  if (!graph) return { cards: [], edges: [], heightOf: defaultHeight as HeightOf }
  const laid = layoutCards(graph, saved, layoutMode ?? layoutModeOf(saved))
  return { cards: laid.cards, edges: graph.edges, heightOf: laid.heightOf }
}
