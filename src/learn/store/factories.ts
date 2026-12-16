/** Constructors and merges: goals / sessions, plus merging two V4 graphs on backup import. */
import type { Conversation, LearnStore, MasteryStatus } from '../types'
import type { StaticResource } from '../static'
import { emptyDocs } from '../groups'
import { pruneTmpToNodes } from '../../lib/tmpStore'
import type { GoalRecord, NodeEdge, NodeRecord } from '../v4/types'

export const STATUSES: MasteryStatus[] = ['learning', 'mastered']
export const ATTEMPT_STATUSES = ['ongoing', 'submitted', 'graded', 'abandoned']

export function makeGoal(rootNodeId: string, question: string, id?: string): GoalRecord {
  const now = Date.now()
  return {
    id: id ?? crypto.randomUUID(),
    title: question || '学习目标',
    rootNodeId: rootNodeId || null,
    question,
    createdAt: now,
    updatedAt: now,
  }
}

export function makeConversation(goalId: string): Conversation {
  const now = Date.now()
  return { id: crypto.randomUUID(), goalId, messages: [], createdAt: now, updatedAt: now }
}

export function mergeLearnStore(base: LearnStore, incoming: LearnStore): LearnStore {
  const nodes: Record<string, NodeRecord> = { ...base.nodes, ...incoming.nodes }
  const seen = new Set(base.edges.map((e) => `${e.from}\u0001${e.to}`))
  const edges: NodeEdge[] = [...base.edges]
  for (const e of incoming.edges) {
    const key = `${e.from}\u0001${e.to}`
    if (seen.has(key)) continue
    seen.add(key)
    edges.push(e)
  }

  const goals = [...base.goals]
  for (const g of incoming.goals) if (!goals.some((x) => x.id === g.id)) goals.push(g)
  const goalIds = new Set(goals.map((g) => g.id))

  const conversations = [...base.conversations]
  const convIds = new Set(conversations.map((c) => c.id))
  for (const c of incoming.conversations) {
    if (!convIds.has(c.id) && goalIds.has(c.goalId)) {
      convIds.add(c.id)
      conversations.push(c)
    }
  }

  const tmp: LearnStore['tmp'] = { ...base.tmp }
  for (const [nodeId, bucket] of Object.entries(incoming.tmp ?? {})) {
    const merged = { ...(tmp[nodeId] ?? {}), ...bucket }
    if (nodes[nodeId] && Object.keys(merged).length) tmp[nodeId] = merged
  }

  const resources: Record<string, StaticResource[]> = { ...(base.resources ?? {}) }
  for (const [goalId, list] of Object.entries(incoming.resources ?? {})) {
    if (!goalIds.has(goalId)) continue
    const byUuid = new Map((resources[goalId] ?? []).map((r) => [r.uuid, r]))
    for (const r of list) byUuid.set(r.uuid, r)
    resources[goalId] = [...byUuid.values()]
  }

  const knowledge = { ...(base.knowledge ?? {}) }
  for (const [goalId, list] of Object.entries(incoming.knowledge ?? {})) {
    if (!goalIds.has(goalId)) continue
    const byId = new Map((knowledge[goalId] ?? []).map((k) => [k.id, k]))
    for (const k of list) byId.set(k.id, k)
    knowledge[goalId] = [...byId.values()]
  }

  return {
    ...base,
    version: 2,
    nodes,
    edges,
    goals,
    conversations,
    tmp: pruneTmpToNodes(tmp, new Set(Object.keys(nodes))),
    resources,
    activeGoalId: base.activeGoalId ?? goals[0]?.id ?? null,
    activeNodeId: base.activeNodeId ?? null,
    activeConversationId: base.activeConversationId ?? null,
    docArea: base.docArea ?? emptyDocs(),
    drafts: base.drafts ?? {},
    docScroll: base.docScroll ?? {},
    localFiles: base.localFiles ?? [],
    favorites: base.favorites ?? [],
    memory: base.memory,
    methods: base.methods,
    workflows: base.workflows,
    schedule: base.schedule,
    videos: base.videos,
    agentTabs: base.agentTabs,
    agentActiveTab: base.agentActiveTab,
    ...(Object.keys(knowledge).length ? { knowledge } : {}),
  }
}
