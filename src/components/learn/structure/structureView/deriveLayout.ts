/**
 * 自动铺排入口：没有存量坐标时按所选方式（默认分层折叠 / 纯密铺）铺整图；
 * 有存量坐标时走旧的「按深度落列 + 父卡旁避让」补位算法，只给新卡找空位。
 *
 * 两套新算法的几何在 layoutModes.ts：它们只在整图重排时生效，不会因为打开老图
 * 就无条件覆盖手拖过的坐标。
 */

import { COL_GAP, ROW_GAP, freeSpotNear, cardWidthOf, type CardPos, type HeightOf, type LayoutMode, type StructureMap } from '../../../../learn/structure'
import { outlineUuid } from '../../../../learn/outlineId'
import { slotAnchorY } from './palette'
import { autoLayoutPositions } from './layoutModes'
import type { CardView } from './viewModel'
import type { CardGraph, CardNode } from './deriveCards'

/** 深度松弛：父 → 子至少深一层；嵌套大纲的宿主文档与大纲同列（文档退回一列） */
function relaxDepths(graph: CardGraph): void {
  const docOf = new Map<string, CardNode>()
  for (const p of graph.cards) {
    if (p.card.kind === 'doc' && p.parent?.card.kind === 'outline') docOf.set(p.card.uuid, p)
  }

  let changed = true
  let rounds = 0
  const maxRounds = graph.cards.length + 2
  while (changed && rounds < maxRounds) {
    changed = false
    rounds++
    // 树边：任何父 → 子都至少深一层（文档 / 大纲 / 挂件一视同仁）
    for (const p of graph.cards) {
      for (const child of p.next) {
        const req = p.depth + 1
        if (child.depth < req) {
          child.depth = req
          changed = true
        }
      }
    }
    // 附身大纲配对：大纲被别的树边接入（嵌套）时，它与其文档同列；否则大纲跟在文档右边一列
    for (const p of graph.cards) {
      if (p.card.kind !== 'outline') continue
      const doc = docOf.get(outlineUuid(p.card.uuid).slice(2))
      if (!doc) continue
      if (p.parent?.card.kind === 'outline') {
        const req = Math.max(p.depth - 1, 1)
        if (doc.depth < req) {
          doc.depth = req
          changed = true
        }
      } else {
        const req = doc.depth + 1
        if (p.depth < req) {
          p.depth = req
          changed = true
        }
      }
    }
  }
}

/** 已存坐标优先；没有的按所选自动铺排方式落位 */
export function layoutCards(
  graph: CardGraph,
  saved: StructureMap | undefined,
  mode: LayoutMode = 'folded',
): { cards: CardView[]; heightOf: HeightOf } {
  const positions: Record<string, CardPos> = saved?.positions ?? {}
  const heightOf: HeightOf = (c) => graph.heightOf(c)

  // 一张卡都没存过坐标 → 走菜单选中的自动铺排（默认分层折叠）。
  // 只要存过至少一张就继续走「存量坐标优先、缺的补位」，避免打开老图时被强制重排。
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
    if (p.slotAnchor) {
      const anchor = placed.get(p.slotAnchor.parent)
      if (anchor) {
        const h = heightOf({ uuid: p.card.uuid, kind: p.card.kind })
        anchorY = anchor.y + slotAnchorY(p.slotAnchor.index) - h / 2
      }
    }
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

    // 未认领具体目标项的子级：围绕父卡中心对称分布
    const unslotted = p.next.filter((c) => !c.placed && !c.slotAnchor)
    if (unslotted.length) {
      const curH = heightOf({ uuid: card.uuid, kind: card.kind })
      let total = 0
      const heights: number[] = []
      for (const child of unslotted) {
        const h = heightOf({ uuid: child.card.uuid, kind: child.card.kind })
        heights.push(h)
        total += h
      }
      total += (unslotted.length - 1) * ROW_GAP
      let y = card.y + curH / 2 - total / 2
      for (let i = 0; i < unslotted.length; i++) {
        unslotted[i].targetAnchorY = y
        y += heights[i] + ROW_GAP
      }
    }
    for (const n of p.next) if (!n.placed) place(n)
  }

  const root = graph.layoutRootId ? byUuid.get(graph.layoutRootId) : undefined
  if (root) place(root)
  // 没连进树的（游离文档 / 游离挂件）：按深度升序补铺，父先于子就位
  const rest = graph.cards.filter((p) => !p.placed)
  rest.sort((a, b) => a.depth - b.depth)
  for (const p of rest) if (!p.placed) place(p)
  return { cards, heightOf }
}
