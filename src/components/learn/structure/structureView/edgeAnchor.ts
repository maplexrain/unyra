/**
 * 连线「从哪一端射出」的锚点解析。
 *
 * 常规树边看大纲卡：线要对准子级对应的那条目标项，而不是卡片顶部固定锚点。
 * 归纳卡是渲染层折叠：`edge.from` 是归纳卡，但数据边真正从被内嵌节点出发，
 * 所以用 `via` 找回那一行，实测圆点优先、没量到按行号兜底。
 */
import { slotAnchorY } from './palette'
import type { CanvasEdge, CardView } from './viewModel'

export function edgeAnchorOf(
  edge: CanvasEdge,
  cards: readonly CardView[],
  dotY: Record<string, number>,
): { from: number } | undefined {
  const from = cards.find((c) => c.uuid === edge.from)
  const to = cards.find((c) => c.uuid === edge.to)
  if (!from) return undefined
  if (from.kind === 'group') {
    if (!edge.via || !to) return undefined
    const index = from.members?.findIndex((m) => m.uuid === edge.via) ?? -1
    if (index < 0) return undefined
    return { from: dotY[`${from.uuid}|${edge.via}`] ?? slotAnchorY(index) }
  }
  if (!to || from.kind !== 'outline') return undefined
  /*
   * 优先用边自己带的 slot，再去按 childId 反查。
   * 反查依赖大纲的 slots 已经填好 childId；首帧（节点数据/认领关系还没摊平）时
   * 会全部落空，anchor 退到 EDGE_ANCHOR_Y，所有线就从卡片右上角一个点射出去。
   */
  const slot = edge.slot
    ? from.slots?.find((s) => s.key === edge.slot)
    : from.slots?.find((s) => s.childId === to.uuid)
  if (!slot) return undefined
  // 实测的圆点位置优先（DOM 量出来的才是真位置）；没量到就按行号算
  return { from: dotY[`${from.uuid}|${slot.key}`] ?? slotAnchorY(slot.index) }
}
