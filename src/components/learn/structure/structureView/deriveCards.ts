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
import { descendantIds, subtreeIds } from './scope'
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
  /** 当前渲染作用域的布局根：根作用域 = goal.rootNodeId，子域 = 被合并节点自己 */
  layoutRootId: string | null
  cards: CardNode[]
  byUuid: Map<string, CardNode>
  /** `slot` 是原边上的目标项 key：连线要对准哪一行，不能靠目标卡反查（反查会在首帧丢） */
  edges: Array<{ from: string; to: string; slot?: string; via?: string }>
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

/**
 * 从 store 组装卡片图（坐标在 deriveLayout 里补）。
 *
 * `scopeOwnerId` 是渲染层子域的根：非空时只取这个节点的**整棵后代子树**
 * （含 owner 自己），根作用域取整个目标图。子域不是数据结构，切换作用域
 * 只是换一个派生入口。
 */
export function buildCardGraph(
  store: LearnStore,
  goalId: string,
  scopeOwnerId?: string | null,
): CardGraph | null {
  const slice = getV4Graph(store)
  const goal = slice.goals.find((g) => g.id === goalId)
  if (!goal) return null

  const ctx = makeCtx(store, slice)
  const owner = scopeOwnerId ? slice.nodes[scopeOwnerId] : null
  if (scopeOwnerId && (!owner || owner.goalId !== goalId)) return null

  const ids = scopeOwnerId
    ? [...subtreeIds(slice, scopeOwnerId)].filter((id) => slice.nodes[id]?.goalId === goalId)
    : Object.values(slice.nodes).filter((n) => n.goalId === goalId).map((n) => n.id)
  /** 当前作用域的成员集合：算「子域 N」时不能只看当前 byUuid（嵌套 bundle 可能已经删掉更深层的卡） */
  const scopeIds = new Set(ids)

  /*
   * 归纳节点 → 被内嵌节点：只在**渲染层**生效。被引用节点不单独出卡，
   * 但它们的出边会被改挂到归纳卡对应行的接入点上（见下方 edges 的 `via`）。
   * 同一节点被多张归纳卡引用时只认第一张，旧数据也不会画出重影。
   */
  const groupOfMember = new Map<string, string>()
  for (const id of ids) {
    const n = slice.nodes[id]
    if (!n || n.kind !== 'group') continue
    const members = (n.data as { memberIds?: string[] }).memberIds ?? []
    for (const memberId of members) {
      if (memberId === id || groupOfMember.has(memberId)) continue
      const member = slice.nodes[memberId]
      if (!member || member.goalId !== goalId || !scopeIds.has(memberId)) continue
      if (member.kind === 'outline' || member.kind === 'group') continue
      groupOfMember.set(memberId, id)
    }
  }

  const byUuid = new Map<string, CardNode>()
  for (const id of ids) {
    const node = slice.nodes[id]
    if (!node) continue
    // 被归纳的节点不单独出卡：它已经在归纳卡的行里。
    if (groupOfMember.has(id)) continue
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
      ...(presented.members ? { members: presented.members } : {}),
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
  let edges: Array<{ from: string; to: string; slot?: string; via?: string }> = []
  const seen = new Set<string>()
  for (const e of slice.edges) {
    const fromGroup = groupOfMember.get(e.from)
    const toGroup = groupOfMember.get(e.to)
    // 指向被内嵌节点的入边不在画布上单画：归纳卡与它共享父级，父边已经落在归纳卡上。
    if (toGroup) continue
    if (fromGroup) {
      // 被内嵌节点的出边改从归纳卡画：`via` 记住真实起点，锚点用它对应的那一行。
      const from = byUuid.get(fromGroup)
      const to = byUuid.get(e.to)
      if (!from || !to || fromGroup === e.to) continue
      const key = `${fromGroup}>${e.to}>${e.from}`
      if (seen.has(key)) continue
      seen.add(key)
      edges.push({ from: fromGroup, to: e.to, via: e.from, ...(e.slot ? { slot: e.slot } : {}) })
      if (!to.parent) {
        to.parent = from
        from.next.push(to)
      }
      continue
    }
    const from = byUuid.get(e.from)
    const to = byUuid.get(e.to)
    if (!from || !to) continue
    const key = `${e.from}>${e.to}`
    if (seen.has(key)) continue
    seen.add(key)
    edges.push({ from: e.from, to: e.to, ...(e.slot ? { slot: e.slot } : {}) })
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
   * 多文件合并 + 渲染子域：
   * 某个父节点下**直接**挂载超过 5 个文件卡时，把这些文件卡从当前卡片图里拿掉，
   * 父卡改成带「文件列表」的卡；store 里的节点和边一条都不动。
   *
   * 关键变化：文件被合并后不再保留「有下级才安全」的过滤——文件自己的整棵
   * 后代子树也一起从当前作用域拿掉，列表行给「子域」入口；进入子域时再从
   * 这个文件重新派生整棵子树。当前作用域的根自己不做合并，否则用户点进
   * 子域后反而看不到它的直接子级。
   */
  const bundleCounts = new Map<string, number>()
  const hidden = new Set<string>()
  for (const [parentId, parent] of byUuid) {
    if (parent.card.kind === 'note' && parent.card.summary) continue
    // 当前子域的根：它的直接子级就是这次要看的正文，不能被合并列表挡住
    if (parentId === scopeOwnerId) continue
    const fileChildren = parent.next.filter((n) => n.card.kind === 'file')
    if (fileChildren.length <= 5) continue

    const items = fileChildren
      .map((n) => {
        const descendants = descendantIds(slice, n.card.uuid).filter((id) => scopeIds.has(id))
        return {
          uuid: n.card.uuid,
          title: n.card.title,
          url: canonicalFileUrl(n.card.file?.url ?? ''),
          fileKind: n.card.file?.fileKind ?? ('local' as const),
          ...(descendants.length
            ? { scope: { ownerNodeId: n.card.uuid, childCount: descendants.length } }
            : {}),
        }
      })
      .sort((a, b) => a.title.localeCompare(b.title, 'zh-Hans-CN'))

    parent.card.fileBundle = { items }
    bundleCounts.set(parentId, items.length)

    for (const n of fileChildren) {
      hidden.add(n.card.uuid)
      for (const id of descendantIds(slice, n.card.uuid)) {
        if (byUuid.has(id)) hidden.add(id)
      }
      n.parent = null
    }
  }

  if (hidden.size) {
    for (const id of hidden) byUuid.delete(id)
    for (const p of byUuid.values()) {
      p.next = p.next.filter((n) => !hidden.has(n.card.uuid))
    }
    edges = edges.filter((e) => !hidden.has(e.from) && !hidden.has(e.to))
  }

  const heightOf = (c: { uuid: string; kind: NodeKind }): number => {
    const node = slice.nodes[c.uuid]
    const base = node ? getKindSpec(node.kind).canvas.measureHeight(node, ctx) : CARD_H
    const bundle = bundleCounts.get(c.uuid)
    return bundle ? base + fileBundleHeight(bundle) : base
  }

  return {
    goalRootId: goal.rootNodeId,
    layoutRootId: scopeOwnerId ?? goal.rootNodeId,
    cards: [...byUuid.values()],
    byUuid,
    edges,
    heightOf,
  }
}




