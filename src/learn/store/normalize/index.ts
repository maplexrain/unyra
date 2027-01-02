/**
 * Deserialization entry: only the V4 single-node table is recognized. Nodes are validated
 * against the registry; edges with dangling ends are pruned; UI state and goal-level
 * ledger get a shape-level cleanup. Old split pools are no longer recognized.
 */
import type {
  Conversation,
  LearnStore,
  LearningGoal,
  MethodEntry,
  WorkflowBook,
} from '../../types'
import type { StaticResource } from '../../static'
import type { GoalKnowledgeItem } from '../../types/knowledge'
import type { Annotation } from '../../types/node'
import { sanitizeAnnotationList } from '../../knowledgeAnnotations'
import { ALL_NODE_KINDS, getKindSpec } from '../../v4/registry'
import { normalizeTags } from '../../v4/tags'
import type { NodeEdge, NodeKind, NodeRecord } from '../../v4/types'
import type { NodeClaim } from '../../v4/model'
import { emptyLearnStore } from '../empty'
import { emptyDocs, ensureSettingsTab } from '../../groups'
import { reconcileCurrentGoal } from '../../groups/currentGoal'
import { normalizeConversation } from './conversation'
import { fixStaticRefs } from './staticRefs'
import { normalizeAgentTabs } from '../../agentTabs'
import { normalizeDrafts } from '../../drafts'
import { normalizeWorkflowEntries } from '../../workflows'
import { normalizeMemoryStore } from '../../memory'
import { normalizeSchedule } from '../../schedule'
import { normalizeStructureBook } from '../../structure'
import { normalizeResourceList } from '../../static/manifest'
import { normalizeRelayStore } from '../../../lib/relayStore'
import { normalizeDocScroll, normalizeFavGroups, normalizeLocalFiles } from './tabs'

const isObject = (v: unknown): v is Record<string, unknown> =>
  !!v && typeof v === 'object' && !Array.isArray(v)

const str = (v: unknown, fallback = ''): string => (typeof v === 'string' ? v : fallback)
const num = (v: unknown, fallback = 0): number => (typeof v === 'number' && Number.isFinite(v) ? v : fallback)

function normalizeClaim(raw: unknown): NodeClaim | undefined {
  if (!isObject(raw)) return undefined
  const agentId = str(raw.agentId)
  const agentName = str(raw.agentName)
  if (!agentId || !agentName) return undefined
  const at = num(raw.at, 0)
  return {
    agentId,
    agentName,
    ...(raw.claimMode === 'agent' || raw.claimMode === 'system' ? { claimMode: raw.claimMode } : {}),
    ...(typeof raw.agentVoice === 'string' && raw.agentVoice ? { agentVoice: raw.agentVoice } : {}),
    ...(typeof raw.avatarId === 'string' && raw.avatarId ? { avatarId: raw.avatarId } : {}),
    at,
  }
}

function normalizeNode(raw: unknown): NodeRecord | null {
  if (!isObject(raw)) return null
  const id = str(raw.id)
  const goalId = str(raw.goalId)
  const kind = str(raw.kind) as NodeKind
  if (!id || !goalId || !ALL_NODE_KINDS.includes(kind)) return null
  const title = str(raw.title).trim()
  if (!title) return null
  const checked = getKindSpec(kind).createData(raw.data ?? {})
  if (!checked.ok || checked.data === undefined) return null
  // `tags` is the current field; read the legacy singular `tag` from old disks as well, so existing tags are not lost.
  const rawTags = Array.isArray(raw.tags) ? raw.tags : raw.tags != null ? [raw.tags] : []
  const tags = normalizeTags([...rawTags, ...(typeof raw.tag === 'string' ? [raw.tag] : [])])
  const claim = normalizeClaim(raw.claim)
  const now = Date.now()
  return {
    id,
    goalId,
    kind,
    title,
    createdAt: num(raw.createdAt, now),
    updatedAt: num(raw.updatedAt, now),
    data: checked.data,
    ...(tags.length ? { tags } : {}),
    ...(claim ? { claim } : {}),
    ...(raw.isNew === true ? { isNew: true } : {}),
    ...(typeof raw.legacyKey === 'string' && raw.legacyKey ? { legacyKey: raw.legacyKey } : {}),
  }
}

function normalizeGoal(raw: unknown, nodeIds: ReadonlySet<string>): LearningGoal | null {
  if (!isObject(raw)) return null
  const id = str(raw.id)
  if (!id) return null
  const root = str(raw.rootNodeId)
  return {
    id,
    title: str(raw.title) || str(raw.question),
    question: str(raw.question),
    ...(typeof raw.groupChatId === 'string' && raw.groupChatId ? { groupChatId: raw.groupChatId } : {}),
    rootNodeId: root && nodeIds.has(root) ? root : null,
    createdAt: num(raw.createdAt, Date.now()),
    updatedAt: num(raw.updatedAt, Date.now()),
  }
}

function normalizeEdges(raw: unknown, nodes: Record<string, NodeRecord>): NodeEdge[] {
  if (!Array.isArray(raw)) return []
  const out: NodeEdge[] = []
  const seen = new Set<string>()
  for (const item of raw) {
    if (!isObject(item)) continue
    const from = str(item.from)
    const to = str(item.to)
    if (!nodes[from] || !nodes[to] || from === to) continue
    const key = `${from}:${to}`
    if (seen.has(key)) continue
    seen.add(key)
    out.push({
      from,
      to,
      ...(typeof item.slot === 'string' && item.slot ? { slot: item.slot } : {}),
      createdAt: num(item.createdAt, Date.now()),
    })
  }
  return out
}

function normalizeKnowledge(
  raw: unknown,
  goalIds: ReadonlySet<string>,
  nodeIds: ReadonlySet<string>,
): Record<string, GoalKnowledgeItem[]> | undefined {
  if (!isObject(raw)) return undefined
  const out: Record<string, GoalKnowledgeItem[]> = {}
  for (const [goalId, list] of Object.entries(raw)) {
    if (!goalIds.has(goalId) || !Array.isArray(list)) continue
    const items: GoalKnowledgeItem[] = []
    for (const item of list) {
      if (!isObject(item)) continue
      const id = str(item.id)
      const term = str(item.term).trim()
      if (!id || !term) continue
      const source = str(item.sourceNodeId)
      const sourceTitle = str(item.sourceTitle)
      const annotation = isObject(item.annotation)
        ? sanitizeAnnotationList([{ ...item.annotation, id }])[0]
        : undefined
      items.push({
        id,
        term,
        summary: str(item.summary),
        ...(source && nodeIds.has(source) ? { sourceNodeId: source } : {}),
        ...(sourceTitle ? { sourceTitle } : {}),
        createdAt: num(item.createdAt, Date.now()),
        ...(typeof item.updatedAt === 'number' ? { updatedAt: item.updatedAt } : {}),
        ...(annotation ? { annotation: { ...annotation, id } } : {}),
      })
    }
    if (items.length) out[goalId] = items
  }
  return Object.keys(out).length ? out : undefined
}

/**
 * Legacy annotation storage per node: migrated into the knowledge base once at load; the
 * node keeps only annotationIds. Reuse the id when present (migration is re-entrant),
 * otherwise assign a stable legacy id from "node + sequence".
 */
function migrateLegacyNodeAnnotations(
  nodes: Record<string, NodeRecord>,
  rawNodes: Record<string, unknown>,
  existing: Record<string, GoalKnowledgeItem[]> | undefined,
): Record<string, GoalKnowledgeItem[]> | undefined {
  const knowledge: Record<string, GoalKnowledgeItem[]> = { ...(existing ?? {}) }
  const now = Date.now()
  let touched = false

  for (const [nodeId, node] of Object.entries(nodes)) {
    const raw = rawNodes[nodeId]
    const rawData = isObject(raw) && isObject(raw.data) ? raw.data : null
    const legacy = rawData && Array.isArray(rawData.annotations)
      ? sanitizeAnnotationList(rawData.annotations)
      : []
    if (!legacy.length) continue

    const bucket = [...(knowledge[node.goalId] ?? [])]
    const byId = new Map(bucket.map((item) => [item.id, item] as const))
    const data = isObject(node.data) ? (node.data as Record<string, unknown>) : {}
    const ids = new Set<string>(
      Array.isArray(data.annotationIds)
        ? data.annotationIds.filter((id): id is string => typeof id === 'string' && !!id)
        : [],
    )

    for (let i = 0; i < legacy.length; i += 1) {
      const annotation: Annotation = legacy[i]
      const id = annotation.id?.trim() || `legacy-${nodeId}-${i}`
      const withId: Annotation = { ...annotation, id }
      const prev = byId.get(id)
      const item: GoalKnowledgeItem = {
        id,
        term: withId.term,
        summary: withId.kind === 'note' ? withId.body.trim() || 'Highlight' : withId.body,
        sourceNodeId: node.id,
        sourceTitle: node.title,
        createdAt: prev?.createdAt ?? withId.createdAt ?? now,
        updatedAt: now,
        annotation: withId,
      }
      const at = bucket.findIndex((x) => x.id === id)
      if (at >= 0) bucket[at] = item
      else bucket.push(item)
      byId.set(id, item)
      ids.add(id)
    }

    knowledge[node.goalId] = bucket
    node.data = { ...data, annotationIds: [...ids] } as NodeRecord['data']
    touched = true
  }

  return touched ? knowledge : existing
}

function normalizeStatic(raw: unknown, goalIds: ReadonlySet<string>): Record<string, StaticResource[]> {
  if (!isObject(raw)) return {}
  const out: Record<string, StaticResource[]> = {}
  for (const [goalId, list] of Object.entries(raw)) {
    if (!goalIds.has(goalId)) continue
    out[goalId] = normalizeResourceList(list)
  }
  return out
}

function normalizeConversations(raw: unknown, goals: Set<string>, nodes: Record<string, NodeRecord>): Conversation[] {
  if (!Array.isArray(raw)) return []
  const out: Conversation[] = []
  const seen = new Set<string>()
  for (const item of raw) {
    const conv = normalizeConversation(item, goals, (id) => nodes[id]?.goalId ?? '')
    if (!conv || seen.has(conv.id)) continue
    seen.add(conv.id)
    out.push(conv)
  }
  return out
}

function normalizeFavoritesRaw(raw: unknown, nodeIds: ReadonlySet<string>): LearnStore['favorites'] {
  if (!Array.isArray(raw)) return undefined
  const items = raw
    .filter(isObject)
    .map((f) => {
      const ref = isObject(f.ref) ? f.ref : {}
      if (ref.kind === 'node') {
        const nodeId = str(ref.nodeId)
        if (!nodeId || !nodeIds.has(nodeId)) return null
        return { ...f, ref } as never
      }
      return f as never
    })
    .filter((f): f is never => !!f)
  return items.length ? (items as LearnStore['favorites']) : undefined
}

function normalizeDocArea(raw: unknown, nodeIds: ReadonlySet<string>): LearnStore['docArea'] {
  if (!isObject(raw) || !Array.isArray(raw.groups)) return emptyDocs()
  const groups = raw.groups
    .filter(isObject)
    .map((g) => {
      const tabs = (Array.isArray(g.tabs) ? g.tabs : [])
        .filter(isObject)
        .filter((tab) => {
          const ref = tab.ref
          if (!isObject(ref)) return false
          if (ref.kind === 'outline') return nodeIds.has(str(ref.nodeId))
          if (ref.kind === 'teach') return nodeIds.has(str(ref.nodeId))
          return true
        })
      const seen = new Set<string>()
      const kept = []
      for (const tab of tabs) {
        const ref = tab.ref as { kind?: string; nodeId?: string }
        if (ref.kind === 'outline' || ref.kind === 'teach') {
          const key = ref.kind + ':' + ref.nodeId
          if (seen.has(key)) continue
          seen.add(key)
        }
        kept.push(tab)
      }
      const active = kept.some((t) => t.id === g.active) ? g.active : (kept[0]?.id ?? null)
      return { ...g, tabs: kept, active }
    })
  return { ...(raw as object), groups } as unknown as LearnStore['docArea']
}
export function normalizeLearnStore(data: unknown): LearnStore | null {
  try {
    if (!isObject(data)) return null
    const empty = emptyLearnStore()
    const rawNodes = data.nodes
    if (!isObject(rawNodes)) return null

    const parsed = Object.values(rawNodes).map(normalizeNode).filter((n): n is NodeRecord => !!n)
    const nodes: Record<string, NodeRecord> = {}
    for (const n of parsed) nodes[n.id] = n

    const goals = (Array.isArray(data.goals) ? data.goals : [])
      .map((g) => normalizeGoal(g, new Set(Object.keys(nodes))))
      .filter((g): g is LearningGoal => !!g)
    const goalIds = new Set(goals.map((g) => g.id))
    for (const id of Object.keys(nodes)) if (!goalIds.has(nodes[id]!.goalId)) delete nodes[id]

    const edges = normalizeEdges(data.edges, nodes)
    const structure = normalizeStructureBook(data.structure, goalIds)
    const ids = new Set(Object.keys(nodes))
    const knowledge = migrateLegacyNodeAnnotations(
      nodes,
      rawNodes,
      normalizeKnowledge(data.knowledge, goalIds, ids),
    )
    const relay = normalizeRelayStore(data.relay)

    const conversations = normalizeConversations(data.conversations, goalIds, nodes)
    const agent = normalizeAgentTabs(data.agentTabs, data.agentActiveTab, {
      goals: goalIds,
      conversations,
    })
    const methods = isObject(data.methods) ? (data.methods as Record<string, MethodEntry[]>) : undefined
    const workflows = isObject(data.workflows) ? (data.workflows as unknown as WorkflowBook) : undefined
    if (workflows?.byGoal) {
      for (const [goalId, list] of Object.entries(workflows.byGoal)) {
        workflows.byGoal[goalId] = normalizeWorkflowEntries(list)
      }
    }

    const activeGoalId = goalIds.has(str(data.activeGoalId)) ? str(data.activeGoalId) : (goals[0]?.id ?? null)
    const activeNodeId = ids.has(str(data.activeNodeId)) ? str(data.activeNodeId) : null
    const activeConversationId =
      conversations.some((c) => c.id === data.activeConversationId) ? str(data.activeConversationId) : null

    const built: LearnStore = {
      ...empty,
      goals,
      nodes,
      edges,
      structure,
      conversations,
      relay,
      memory: normalizeMemoryStore(data.memory, undefined, goalIds),
      ...(methods ? { methods } : {}),
      ...(workflows ? { workflows } : {}),
      resources: normalizeStatic(data.resources, goalIds),
      knowledge,
      schedule: normalizeSchedule(data.schedule),
      videos: Array.isArray(data.videos) ? (data.videos as LearnStore['videos']) : undefined,
      activeGoalId,
      activeNodeId,
      activeConversationId,
      docArea: ensureSettingsTab(normalizeDocArea(data.docArea, ids)),
      drafts: normalizeDrafts(data.drafts, ids),
      docScroll: normalizeDocScroll(data.docScroll),
      localFiles: normalizeLocalFiles(data.localFiles),
      favorites: normalizeFavoritesRaw(data.favorites, ids),
      favGroups: normalizeFavGroups(data.favGroups),
      agentTabs: agent.tabs,
      agentActiveTab: agent.active,
      ...(typeof data.lastGroupChatId === 'string' && data.lastGroupChatId ? { lastGroupChatId: data.lastGroupChatId } : {}),
    }
    /*
     * Converge "current goal" once on read too (see groups/currentGoal): an archive left by
     * the previous version may persist the forked state "a's agent page is on screen but
     * activeGoalId is b". If convergence only happened at the write entry, after a restart
     * the user would still see the old fork for a moment until the next tap heals it.
     */
    return reconcileCurrentGoal(fixStaticRefs(built))
  } catch {
    return null
  }
}











