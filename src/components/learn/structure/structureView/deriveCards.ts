/**
 * 卡片与连线的组装：切片进、待铺排的卡片图出（不含坐标）。
 *
 * 与 V3 的差别：不再分别读 8 个分池、不再手写 9 个 kind 分支——所有卡面文案与高度
 * 都来自 `getKindSpec(kind).canvas`，拓扑全部来自切片里的 nodes / edges。
 */

import type { Annotation, LearnStore } from '../../../../learn/types'
import type { NodeRecord } from '../../../../learn/v4/types'
import { resolveProjectRoot } from '../../../../learn/v4/projectView'
import { getV4Graph, getNodeOfKind } from '../../../../learn/v4/selectors'
import { outlineUuid } from '../../../../learn/outlineId'
import { childrenOf, parentsOf } from '../../../../learn/v4/graph'
import { getKindSpec } from '../../../../learn/v4/registry'
import { CARD_H } from '../../../../learn/v4/canvasMetrics'
import { canonicalFileUrl } from '../../../../learn/pathAliases'
import { fileBundleHeight } from './fileBundle'
import type { CanvasCtx, NodeKind, SlotView, V4GraphSlice } from '../../../../learn/v4/types'
import type { CardView } from './viewModel'

/** 铺排阶段还要用的卡片节点（坐标未定，父子关系已连） */
export interface CardNode {
  card: Omit<CardView, 'x' | 'y'>
  depth: number
  anchorY: number
  next: CardNode[]
  parent: CardNode | null
  slotAnchor?: { parent: string; index: number }
  targetAnchorY?: number
  placed?: boolean
}

export interface CardGraph {
  goalRootId: string | null
  cards: CardNode[]
  byUuid: Map<string, CardNode>
  edges: Array<{ from: string; to: string }>
  heightOf: (c: { uuid: string; kind: NodeKind }) => number
}

/** 画布呈现用的上下文：切片 + 少量 V3 侧辅助（视频资源、项目根） */
function makeCtx(store: LearnStore, slice: V4GraphSlice): CanvasCtx {
  const node = (id: string) => slice.nodes[id]
  return {
    kindOf: (id) => node(id)?.kind ?? null,
    titleOf: (id) => node(id)?.title ?? '',
    childCount: (id) => childrenOf(slice, id).length,
    parentOf: (id) => parentsOf(slice, id)[0] ?? null,
    isDetached: (id) => parentsOf(slice, id).length === 0,
    linksOf: (id) => childrenOf(slice, id).map((cid) => {
      const edge = slice.edges.find((e) => e.from === id && e.to === cid)
      return { id: cid, slot: edge?.slot }
    }),
    claimLabelOf: (id) => {
      const edge = slice.edges.find((e) => e.to === id && e.slot)
      const parent = edge ? slice.nodes[edge.from] : undefined
      if (!edge || !parent || parent.kind !== 'outline') return ''
      const children = (parent.data as { children?: Array<{ key: string; title: string }> }).children ?? []
      return children.find((c) => c.key === edge.slot)?.title ?? ''
    },
    videoOf: (videoId) => {
      const v = (store.videos ?? []).find((x) => x.id === videoId)
      return v ? { title: v.title, input: v.input } : null
    },
    projectResolved: (id) => {
      const rec = getNodeOfKind(store, id, 'project')
      if (!rec) return null
      return resolveProjectRoot(store, { ...rec.data, id: rec.id, title: rec.title, goalId: rec.goalId } as never)
    },
  }
}

/**
 * 大纲卡的目标项对号：认领边（from 大纲 + slot）优先；旧数据没有 slot 时按
 * 节点 `key` 对号（V3 的 key 随迁移留在投影里，这里只读它做兜底）。
 */
/** 文档被大纲的某个目标项认领时，卡片用目标项标题；断线后回落到自己的标题。 */
function claimedTitle(slice: V4GraphSlice, docId: string): string | undefined {
  const inEdge = slice.edges.find((e) => e.to === docId && e.slot)
  if (!inEdge?.slot) return undefined
  const outlineId = childrenOf(slice, inEdge.from).find((id) => slice.nodes[id]?.kind === 'outline')
  const outline = outlineId ? slice.nodes[outlineId] : undefined
  if (!outline || outline.kind !== 'outline') return undefined
  return (outline as NodeRecord<'outline'>).data.children.find((c: { key: string }) => c.key === inEdge.slot)?.title
}

function fillSlots<T extends SlotView>(slice: V4GraphSlice, id: string, slots: T[]): T[] {
  return slots.map((slot) => {
    const claimed = slice.edges.find((e) => e.from === id && e.slot === slot.key)
    if (claimed) return { ...slot, childId: claimed.to }
    const legacy = childrenOf(slice, id).find((cid) => slice.nodes[cid]?.legacyKey === slot.key)
    return { ...slot, childId: legacy }
  })
}

/** 从 store 组装卡片图（坐标在 deriveLayout 里补） */
export function buildCardGraph(store: LearnStore, goalId: string): CardGraph | null {
  const slice = getV4Graph(store)
  const goal = slice.goals.find((g) => g.id === goalId)
  if (!goal) return null

  const ctx = makeCtx(store, slice)
  const ids = Object.values(slice.nodes).filter((n) => n.goalId === goalId).map((n) => n.id)

  const byUuid = new Map<string, CardNode>()
  for (const id of ids) {
    const node = slice.nodes[id]
    if (!node) continue
    const presented = getKindSpec(node.kind).canvas.present(node, ctx)
    const claimed = node.kind === 'doc' ? claimedTitle(slice, node.id) : undefined
    // 教学文档、网页节点与本地文件节点都把标注存在自己的 data 上；拓扑卡只负责统计与回跳
    const annotations =
      node.kind === 'doc' || node.kind === 'web' || node.kind === 'file'
        ? (node.data as { annotations?: Annotation[] }).annotations
        : undefined
    const card: Omit<CardView, 'x' | 'y'> = {
      uuid: id,
      kind: node.kind,
      title: claimed ?? presented.title,
      subtitle: presented.subtitle,
      ...(presented.excerpt ? { excerpt: presented.excerpt } : {}),
      ...(presented.blank ? { blank: true } : {}),
      ...(presented.summary ? { summary: presented.summary } : {}),
      ...(presented.hasGuide ? { hasGuide: true } : {}),
      ...(presented.attempts ? { attempts: presented.attempts } : {}),
      ...(presented.project ? { project: presented.project } : {}),
      ...(presented.file ? { file: presented.file } : {}),
      ...(presented.web ? { web: presented.web } : {}),
      ...(presented.video ? { video: presented.video } : {}),
      ...(annotations && annotations.length ? { annotations } : {}),
      ...(node.isNew ? { isNew: true } : {}),
      ...(node.kind === 'outline' && parentsOf(slice, id).length === 0 ? { free: true } : {}),
    }
    if (presented.slots) {
      card.slots = fillSlots(slice, id, presented.slots).map((s) => ({
        key: s.key,
        title: s.label,
        index: s.index,
        childId: s.childId ?? null,
      }))
    }
    byUuid.set(id, { card, depth: 1, anchorY: 0, next: [], parent: null })
  }

  /* 连线：切片里的边（已在 bridge 侧把「文档 → 树成员」翻译成「大纲 → 子级」） */
  let edges: Array<{ from: string; to: string }> = []
  const seen = new Set<string>()
  for (const e of slice.edges) {
    const from = byUuid.get(e.from)
    const to = byUuid.get(e.to)
    if (!from || !to) continue
    const key = `${e.from}>${e.to}`
    if (seen.has(key)) continue
    seen.add(key)
    edges.push({ from: e.from, to: e.to })
    if (!to.parent) {
      to.parent = from
      from.next.push(to)
    }
    if (from.card.kind === 'outline' && e.slot) {
      const index = from.card.slots?.findIndex((s) => s.key === e.slot) ?? -1
      if (index >= 0) to.slotAnchor = { parent: from.card.uuid, index }
    }
  }

  /* 附身大纲与宿主文档配对：非嵌套 → 文档带着大纲；嵌套 → 文档贴在父大纲右边同列 */
  for (const [id, p] of byUuid) {
    if (p.card.kind !== 'doc') continue
    const o = byUuid.get(outlineUuid(id))
    if (!o) continue
    const nestedIn = parentsOf(slice, o.card.uuid).some((pid) => slice.nodes[pid]?.kind === 'outline')
    if (nestedIn) {
      p.parent = o
      o.next.unshift(p)
    } else if (!o.parent) {
      o.parent = p
      p.next.push(o)
    }
  }

  /* 大纲的子级顺序 = 目标项顺序（宿主文档排最前，认出目标项的按行号） */
  for (const p of byUuid.values()) {
    if (p.card.kind !== 'outline') continue
    const hostId = p.card.free ? '' : outlineUuid(p.card.uuid).slice(2)
    const slots = p.card.slots ?? []
    const rank = (uuid: string): number => {
      if (hostId && uuid === hostId) return -1
      const i = slots.findIndex((s) => s.childId === uuid)
      return i >= 0 ? i : slots.length
    }
    p.next.sort((a, b) => rank(a.card.uuid) - rank(b.card.uuid))
  }

  /*
   * 多文件合并（纯渲染层）：
   * 某个父节点下**直接**挂载超过 5 个文件卡时，把这些文件卡从卡片图里拿掉，父卡改成
   * 一个带「文件列表」的卡；store 里的节点和边一条都不动。只合并「无下级、只有这一个
   * 父节点」的文件卡，避免隐藏后把它的子卡变成孤立节点；不满足条件的文件卡继续单独
   * 显示，绝不拿它们凑数。
   */
  const bundleCounts = new Map<string, number>()
  for (const [parentId, parent] of byUuid) {
    if (parent.card.kind === 'note' && parent.card.summary) continue
    const fileChildren = parent.next.filter((n) => n.card.kind === 'file')
    if (fileChildren.length <= 5) continue
    const safe = fileChildren.filter(
      (n) => n.next.length === 0 && parentsOf(slice, n.card.uuid).length === 1,
    )
    if (safe.length <= 5) continue
    const items = safe
      .map((n) => ({
        uuid: n.card.uuid,
        title: n.card.title,
        url: canonicalFileUrl(n.card.file?.url ?? ''),
        fileKind: n.card.file?.fileKind ?? ('local' as const),
      }))
      .sort((a, b) => a.title.localeCompare(b.title, 'zh-Hans-CN'))
    parent.card.fileBundle = { items }
    bundleCounts.set(parentId, items.length)
    for (const n of safe) {
      byUuid.delete(n.card.uuid)
      n.parent = null
    }
    parent.next = parent.next.filter((n) => !safe.includes(n))
    const hidden = new Set(safe.map((n) => n.card.uuid))
    edges = edges.filter((e) => !hidden.has(e.from) && !hidden.has(e.to))
  }

  const heightOf = (c: { uuid: string; kind: NodeKind }): number => {
    const node = slice.nodes[c.uuid]
    const base = node ? getKindSpec(node.kind).canvas.measureHeight(node, ctx) : CARD_H
    const bundle = bundleCounts.get(c.uuid)
    return bundle ? base + fileBundleHeight(bundle) : base
  }

  return { goalRootId: goal.rootNodeId, cards: [...byUuid.values()], byUuid, edges, heightOf }
}




