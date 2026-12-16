/** V4 test fixture: build a single-node-table store uniformly, avoiding hand-writing NodeRecord fields in every case. */
import { emptyLearnStore } from '../../src/learn/store/empty'
import type { LearnStore } from '../../src/learn/types'
import type { GoalRecord, NodeEdge, NodeKind, NodeRecord } from '../../src/learn/v4/types'

export const FIXTURE_NOW = 1700000000000

export function goalRecord(id: string, title: string, rootNodeId: string | null = null): GoalRecord {
  return { id, title, question: title, rootNodeId, createdAt: FIXTURE_NOW, updatedAt: FIXTURE_NOW }
}

export function docNode(id: string, title: string, goalId = 'g1', text = ''): NodeRecord<'doc'> {
  return {
    id, goalId, kind: 'doc', title, createdAt: FIXTURE_NOW, updatedAt: FIXTURE_NOW,
    data: { teaching: text, description: '', status: 'learning', annotationIds: [], origin: 'user' },
  }
}

export function fileNode(id: string, title: string, content = '', goalId = 'g1'): NodeRecord<'file'> {
  return {
    id,
    goalId,
    kind: 'file',
    title,
    createdAt: FIXTURE_NOW,
    updatedAt: FIXTURE_NOW,
    data: { fileKind: 'local', url: `@files/${title || id}.md`, pathBound: true, ...(content ? { cachedContent: content } : {}) },
  }
}

/** Alias kept for legacy cases: notes are gone, uniformly returns a file node */
export const noteNode = fileNode

export function makeV4Store(nodes: NodeRecord[] = [], goals: GoalRecord[] = [], edges: NodeEdge[] = []): LearnStore {
  return {
    ...emptyLearnStore(),
    nodes: Object.fromEntries(nodes.map((n) => [n.id, n])),
    goals,
    edges,
    activeGoalId: goals[0]?.id ?? null,
    activeNodeId: goals[0]?.rootNodeId ?? null,
  }
}

export function addV4Node(store: LearnStore, node: NodeRecord, parent?: string): LearnStore {
  return {
    ...store,
    nodes: { ...store.nodes, [node.id]: node },
    edges: parent ? [...store.edges, { from: parent, to: node.id, createdAt: FIXTURE_NOW }] : store.edges,
  }
}

export function addV4Edge(store: LearnStore, from: string, to: string, slot?: string): LearnStore {
  return { ...store, edges: [...store.edges, { from, to, slot, createdAt: FIXTURE_NOW }] }
}

export function nodeOfKind<K extends NodeKind>(store: LearnStore, kind: K): NodeRecord<K>[] {
  return Object.values(store.nodes).filter((n): n is NodeRecord<K> => n.kind === kind)
}

