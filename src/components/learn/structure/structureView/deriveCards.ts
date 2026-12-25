/**
 * Assemble cards and edges: slice in, a layout-ready card graph out (coordinates excluded).
 *
 * Difference from V3: no longer read 8 separate pools or hand-write 9 kind branches — all card
 * copy and height come from `getKindSpec(kind).canvas`, and topology comes entirely from the
 * slice's nodes / edges.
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
import { t } from '../../../../i18n'
import type { CanvasCtx, NodeKind, V4GraphSlice } from '../../../../learn/v4/types'
import type { CardView } from './viewModel'

/** Card nodes still needed by the layout phase (coordinates unset, parent-child already connected). */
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
  /** Layout root: always the goal's root node. */
  layoutRootId: string | null
  cards: CardNode[]
  byUuid: Map<string, CardNode>
  /** `via` is the real origin when routing through a summary card; ordinary edges leave it unset. */
  edges: Array<{ from: string; to: string; via?: string }>
  heightOf: (c: { uuid: string; kind: NodeKind }) => number
}

const PLACEHOLDER_TITLES = new Set([
  'New document',
  'Untitled node',
  'Untitled video',
  'Untitled exam',
  'Untitled open-book exam',
  'Untitled classroom',
  'New super document',
  'New classroom',
  'Untitled.md',
  'Untitled.txt',
  'Untitled.tex',
  'Untitled.docx',
  'Super document',
  'Exam',
  'Open-book exam',
  'Classroom',
  'File',
  'Group node',
])

/** Placeholder titles are created before a language switch (or under another locale); translate them at the display layer only. */
function displayTitle(title: string): string {
  return PLACEHOLDER_TITLES.has(title) ? t(title) : title
}

/** Context for the canvas presentation: slice + a few V3-side helpers (video resource, project root). */
function makeCtx(store: LearnStore, slice: V4GraphSlice): CanvasCtx {
  const node = (id: string) => slice.nodes[id]
  /* Within one derivation round, card height and card face both need this judgment; cached per node, so even a long body is scanned once. */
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
    webOf: (id) => {
      const rec = getNodeOfKind(store, id, 'web')
      if (!rec) return null
      return { url: rec.data.url, ...(rec.data.icon ? { icon: rec.data.icon } : {}) }
    },
    createdAtOf: (id) => node(id)?.createdAt,
    /* Summary-row hover tip: reuse each card's own subtitle (already distilled by kind);
           no separate field readout here, so new node types do not need another pass. */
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
 * Assemble the card graph from the store (coordinates are filled in deriveLayout).
 */
export function buildCardGraph(store: LearnStore, goalId: string): CardGraph | null {
  const slice = getV4Graph(store)
  const goal = slice.goals.find((g) => g.id === goalId)
  if (!goal) return null

  const ctx = makeCtx(store, slice)
  const ids = Object.values(slice.nodes).filter((n) => n.goalId === goalId).map((n) => n.id)

  /*
   * Summary node → embedded node: applies in the **render layer** only. Referenced nodes do not
   * get their own card, but their outgoing edges are re-attached to the attachment point on the
   * matching row of the summary card (see `via` on edges below). When one node is referenced by
   * several summary cards, only the first counts; legacy data does not draw ghosts.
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
    // The summarized node gets no own card: it already sits in the summary card's row.
    if (groupOfMember.has(id)) continue
    const presented = getKindSpec(node.kind).canvas.present(node, ctx)
    // Full annotation data lives in the goal knowledge base; the node carries only an index, and the card shows stats and jumps back.
    const rawIds = (node.data as { annotationIds?: string[] }).annotationIds
    const annotations = annotationsFromIndex(annotationIndex, rawIds ?? [])
    const card: Omit<CardView, 'x' | 'y'> = {
      uuid: id,
      kind: node.kind,
      title: displayTitle(presented.title),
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
      ...(node.claim ? { claim: node.claim } : {}),
    }
    byUuid.set(id, { card, depth: 1, anchorY: 0, next: [], parent: null })
  }

  /* Edges: edges from the slice (the bridge side already translated 'doc → tree member' into 'parent → child'). */
  const edges: Array<{ from: string; to: string; via?: string }> = []
  const seen = new Set<string>()
  for (const e of slice.edges) {
    const fromGroup = groupOfMember.get(e.from)
    const toGroup = groupOfMember.get(e.to)
    // Incoming edges pointing at an embedded node are not drawn on the canvas alone: the summary card shares its parent, and the parent edge already lands on the summary card.
    if (toGroup) continue
    if (fromGroup) {
      // The embedded node's outgoing edges are drawn from the summary card: `via` records the real origin, and the anchor uses its matching row.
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




