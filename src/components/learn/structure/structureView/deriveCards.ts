/**
 * 卡片与连线的组装：切片进、待铺排的卡片图出（不含坐标）。
 *
 * 与 V3 的差别：不再分别读 8 个分池、不再手写 9 个 kind 分支——所有卡面文案与高度
 * 都来自 `getKindSpec(kind).canvas`，拓扑全部来自切片里的 nodes / edges。
 */

import type { LearnStore } from '../../../../learn/types'
import { resolveProjectRoot } from '../../../../learn/v4/projectView'
import { getV4Graph, getNodeOfKind } from '../../../../learn/v4/selectors'
import { childrenOf, parentsOf } from '../../../../learn/v4/graph'
import { getKindSpec } from '../../../../learn/v4/registry'
import { CARD_H } from '../../../../learn/v4/canvasMetrics'
import { learnLinksInMarkdown } from '../../../../lib/nodeLink'
import type { LearnLinkEntry } from '../../../../lib/nodeLink'
import { annotationsFromIndex, knowledgeAnnotationIndex } from '../../../../learn/knowledgeAnnotations'
import type { CanvasCtx, NodeKind, V4GraphSlice } from '../../../../learn/v4/types'
import type { CardView } from './viewModel'

/** 铺排阶段还要用的卡片节点（坐标未定，父子关系已连） */
export interface CardNode {
  card: Omit<CardView, 'x' | 'y'>
  depth: number
  anchorY: number
  next: CardNode[]
  parent: CardNode | null
  targetAnchorY?: number
  placed?: boolean
}

export interface CardGraph {
  goalRootId: string | null
  /** 布局根：始终是目标的根节点 */
  layoutRootId: string | null
  cards: CardNode[]
  byUuid: Map<string, CardNode>
  /** `via` 是归纳卡中转时的真实起点；普通边不填 */
  edges: Array<{ from: string; to: string; via?: string }>
  heightOf: (c: { uuid: string; kind: NodeKind }) => number
}

/** 画布呈现用的上下文：切片 + 少量 V3 侧辅助（视频资源、项目根） */
function makeCtx(store: LearnStore, slice: V4GraphSlice): CanvasCtx {
  const node = (id: string) => slice.nodes[id]
  /* 同一轮派生里，卡高与卡面都要这份判断；按节点缓存，正文再长也只扫一遍 */
  const learnCache = new Map<string, LearnLinkEntry[]>()
  const learnOf = (id: string): LearnLinkEntry[] => {
    const cached = learnCache.get(id)
    if (cached) return cached
    const rec = node(id)
    const data = rec?.data as { teaching?: unknown } | undefined
    const teaching = typeof data?.teaching === 'string' ? data.teaching : ''
    const entries = rec?.kind === 'doc' ? learnLinksInMarkdown(teaching) : []
    learnCache.set(id, entries)
    return entries
  }
  const ctx: CanvasCtx = {
    kindOf: (id) => node(id)?.kind ?? null,
    titleOf: (id) => node(id)?.title ?? '',
    childCount: (id) => childrenOf(slice, id).length,
    parentOf: (id) => parentsOf(slice, id)[0] ?? null,
    isDetached: (id) => parentsOf(slice, id).length === 0,
    videoOf: (videoId) => {
      const v = (store.videos ?? []).find((x) => x.id === videoId)
      return v ? { title: v.title, input: v.input } : null
    },
    projectResolved: (id) => {
      const rec = getNodeOfKind(store, id, 'directory')
      if (!rec) return null
      return resolveProjectRoot(store, { ...rec.data, id: rec.id, title: rec.title, goalId: rec.goalId } as never)
    },
    fileOf: (id) => {
      const rec = getNodeOfKind(store, id, 'file')
      if (!rec) return null
      const fileKind = rec.data.fileKind === 'web' ? 'web' : 'local'
      return { fileKind, url: rec.data.url }
    },
    createdAtOf: (id) => node(id)?.createdAt,
    /* 归纳行悬停 tip：复用各类卡面自己的 subtitle（已经按 kind 提炼过），
       不在这里另写一套字段读取，免得新节点类型又要补一遍。 */
    summaryOf: (id) => {
      const rec = node(id)
      if (!rec) return undefined
      const subtitle = getKindSpec(rec.kind).canvas.present(rec, ctx).subtitle
      return typeof subtitle === 'string' && subtitle.trim() ? subtitle.trim() : undefined
    },
    tagsOf: (id) => {
      const tags = node(id)?.tags
      return tags?.length ? tags : undefined
    },
    learnOf,
  }
  return ctx
}

/**
 * 从 store 组装卡片图（坐标在 deriveLayout 里补）。
 */
export function buildCardGraph(store: LearnStore, goalId: string): CardGraph | null {
  const slice = getV4Graph(store)
  const goal = slice.goals.find((g) => g.id === goalId)
  if (!goal) return null

  const ctx = makeCtx(store, slice)
  const ids = Object.values(slice.nodes).filter((n) => n.goalId === goalId).map((n) => n.id)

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
      if (!member || member.goalId !== goalId) continue
      if (member.kind === 'group') continue
      groupOfMember.set(memberId, id)
    }
  }

  const byUuid = new Map<string, CardNode>()
  const annotationIndex = knowledgeAnnotationIndex(slice.knowledge[goalId])
  for (const id of ids) {
    const node = slice.nodes[id]
    if (!node) continue
    // 被归纳的节点不单独出卡：它已经在归纳卡的行里。
    if (groupOfMember.has(id)) continue
    const presented = getKindSpec(node.kind).canvas.present(node, ctx)
    // 注解完整数据在目标知识库；节点只带索引，卡面只做统计与回跳
    const rawIds = (node.data as { annotationIds?: string[] }).annotationIds
    const annotations = annotationsFromIndex(annotationIndex, rawIds ?? [])
    const card: Omit<CardView, 'x' | 'y'> = {
      uuid: id,
      kind: node.kind,
      title: presented.title,
      subtitle: presented.subtitle,
      createdAt: node.createdAt,
      ...(node.tags?.length ? { tags: node.tags } : {}),
      ...(presented.excerpt ? { excerpt: presented.excerpt } : {}),
      ...(presented.learn?.length ? { learn: presented.learn } : {}),
      ...(presented.blank ? { blank: true } : {}),
      ...(presented.summary ? { summary: presented.summary } : {}),
      ...(presented.attempts ? { attempts: presented.attempts } : {}),
      ...(presented.project ? { project: presented.project } : {}),
      ...(presented.file ? { file: presented.file } : {}),
      ...(presented.web ? { web: presented.web } : {}),
      ...(presented.video ? { video: presented.video } : {}),
      ...(presented.members ? { members: presented.members } : {}),
      ...(annotations && annotations.length ? { annotations } : {}),
      ...(node.isNew ? { isNew: true } : {}),
    }
    byUuid.set(id, { card, depth: 1, anchorY: 0, next: [], parent: null })
  }

  /* 连线：切片里的边（已在 bridge 侧把「文档 → 树成员」翻译成「父节点 → 子级」） */
  const edges: Array<{ from: string; to: string; via?: string }> = []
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
      edges.push({ from: fromGroup, to: e.to, via: e.from })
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
    edges.push({ from: e.from, to: e.to })
    if (!to.parent) {
      to.parent = from
      from.next.push(to)
    }
  }

  const heightOf = (c: { uuid: string; kind: NodeKind }): number => {
    const node = slice.nodes[c.uuid]
    return node ? getKindSpec(node.kind).canvas.measureHeight(node, ctx) : CARD_H
  }

  return {
    goalRootId: goal.rootNodeId,
    layoutRootId: goal.rootNodeId,
    cards: [...byUuid.values()],
    byUuid,
    edges,
    heightOf,
  }
}




