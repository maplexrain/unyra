/**
 * Read-only view (session slice): projects the V4 graph into the view shape the UI still uses;
 * all writes go through storeOps.
 */
import type { LearnStore, AnnotationPatch } from '../types'
import { getAllNodes, getNode } from './selectors'
import { patchNodeDataInStore, updateNodeInStore } from './storeOps'
import type { NodeRecord } from './types'
import { annotationKey, createAnnotation, findAnnotationById, type AnnotationInput } from '../annotationModel'
import {
  annotationsOfNode,
  removeNodeAnnotation,
  replaceNodeAnnotations,
} from '../knowledgeAnnotations'

type Conversation = LearnStore['conversations'][number]

export function conversationById(store: LearnStore, id: string): Conversation | undefined {
  return store.conversations.find((c) => c.id === id)
}

export function resolveDisplayedConversation(store: LearnStore, goalId: string): string | null {
  const activeTab = store.agentActiveTab
  if (activeTab?.startsWith('ga:')) {
    const raw = activeTab.slice(3)
    const idx = raw.indexOf(':')
    const tabGoalId = idx >= 0 ? raw.slice(0, idx) : raw
    const convId = idx >= 0 ? raw.slice(idx + 1) : null
    if (tabGoalId === goalId) {
      if (convId) {
        const conv = conversationById(store, convId)
        if (conv?.goalId === goalId) return conv.id
      }
      const tab = store.agentTabs?.find((t) => t.kind === 'goal' && t.goalId === goalId && (!convId || t.conversationId === convId))
      if (tab?.conversationId) {
        const conv = conversationById(store, tab.conversationId)
        if (conv?.goalId === goalId) return conv.id
      }
    }
  }
  if (store.activeConversationId) {
    const conv = conversationById(store, store.activeConversationId)
    if (conv?.goalId === goalId) return conv.id
  }
  const tab = store.agentTabs?.find((t) => t.kind === 'goal' && t.goalId === goalId && t.conversationId)
  if (tab?.conversationId) {
    const conv = conversationById(store, tab.conversationId)
    if (conv?.goalId === goalId) return conv.id
  }
  const list = store.conversations.filter((c) => c.goalId === goalId).sort((a, b) => a.createdAt - b.createdAt)
  return list.length ? list[list.length - 1].id : null
}

export function deleteMessage(store: LearnStore, conversationId: string, messageId: string): LearnStore {
  return {
    ...store,
    conversations: store.conversations.map((c) =>
      c.id === conversationId ? { ...c, messages: c.messages.filter((m) => m.id !== messageId), updatedAt: Date.now() } : c,
    ),
  }
}

export function updateMessageText(store: LearnStore, conversationId: string, messageId: string, text: string): LearnStore {
  return {
    ...store,
    conversations: store.conversations.map((c) => {
      if (c.id !== conversationId) return c
      const messages = c.messages.map((m) => {
        if (m.id !== messageId) return m
        if (m.role === 'user') return { ...m, parts: [{ type: 'text' as const, text }], ts: Date.now() }
        const textParts = m.parts.filter((p) => p.type === 'text')
        const rest = m.parts.filter((p) => p.type !== 'text')
        if (!textParts.length) return { ...m, parts: [...rest, { type: 'text' as const, text }] }
        const firstTextIdx = m.parts.findIndex((p) => p.type === 'text')
        return { ...m, parts: m.parts.map((p, i) => (i === firstTextIdx ? { type: 'text' as const, text } : p)) }
      })
      return { ...c, messages, updatedAt: Date.now() }
    }),
  }
}

export function addConversation(store: LearnStore, goalId: string): { store: LearnStore; conversation: Conversation } {
  const now = Date.now()
  const conversation: Conversation = { id: crypto.randomUUID(), goalId, messages: [], createdAt: now, updatedAt: now }
  return { store: { ...store, conversations: [...store.conversations, conversation] }, conversation }
}

export function latestConversation(store: LearnStore, goalId: string): Conversation | undefined {
  const list = store.conversations.filter((c) => c.goalId === goalId).sort((a, b) => a.createdAt - b.createdAt)
  return list.length ? list[list.length - 1] : undefined
}

export function deleteConversation(store: LearnStore, conversationId: string): LearnStore {
  const conv = conversationById(store, conversationId)
  if (!conv) return store
  const sameGoal = store.conversations.filter((c) => c.goalId === conv.goalId)
  if (sameGoal.length <= 1) {
    return {
      ...store,
      conversations: store.conversations.map((c) => (c.id === conversationId ? { ...c, messages: [], title: undefined, summary: undefined, systemPrompt: undefined, updatedAt: Date.now() } : c)),
    }
  }
  return {
    ...store,
    conversations: store.conversations.filter((c) => c.id !== conversationId),
    activeConversationId: store.activeConversationId === conversationId ? null : store.activeConversationId,
  }
}

export function updateDoc(store: LearnStore, nodeId: string, content: string): LearnStore {
  const rec = getNode(store, nodeId)
  if (rec?.kind !== 'doc') return store
  const doc = rec as NodeRecord<'doc'>
  const r = patchNodeDataInStore(store, nodeId, 'doc', { ...doc.data, teaching: content })
  return r.ok ? r.store : store
}

/**
 * Write one annotation.
 *
 * The caller must supply the location via `anchor`; the store no longer guesses position from
 * `term`, nor upserts on `term`. An input with the same `id` updates that record; otherwise a
 * new record is appended.
 */
export function addAnnotation(
  store: LearnStore,
  nodeId: string,
  input: AnnotationInput,
): LearnStore {
  const rec = getNode(store, nodeId)
  // Docs / web pages / files (PDF) share the same annotation ledger; the node only stores an id index
  if (rec?.kind !== 'doc' && rec?.kind !== 'web' && rec?.kind !== 'file') return store
  const term = input.term.trim()
  if (!term) return store
  if (input.kind !== 'note' && !input.body.trim()) return store
  const list = annotationsOfNode(store, nodeId)
  const entry = createAnnotation({ ...input, term })
  const index = list.findIndex((a) => a.id === entry.id || annotationKey(a) === `id:${entry.id}`)
  const next =
    index >= 0
      ? list.map((a, i) => (i === index ? { ...a, ...entry } : a))
      : [...list, entry]
  return replaceNodeAnnotations(store, nodeId, next)
}

/**
 * Change only gloss-related fields: identity and location stay untouched.
 *
 * After the marker-system rework, one annotation can carry multiple glosses, designate a first
 * gloss, and toggle a global marker, so the patch type is relaxed to these fields; body still
 * stays in sync with the first gloss (computed by annotationModel).
 */
export function updateAnnotation(
  store: LearnStore,
  nodeId: string,
  annotationId: string,
  patch: AnnotationPatch,
): LearnStore {
  const rec = getNode(store, nodeId)
  if (rec?.kind !== 'doc' && rec?.kind !== 'web' && rec?.kind !== 'file') return store
  const list = annotationsOfNode(store, nodeId)
  const target = findAnnotationById(list, annotationId)
  if (!target) return store
  const targetKey = annotationKey(target)
  const next = list.map((a) => {
    if (annotationKey(a) !== targetKey) return a
    const nextA: typeof a = {
      ...a,
      ...(patch.body !== undefined ? { body: patch.body } : {}),
      ...(patch.kind !== undefined ? { kind: patch.kind } : {}),
      ...(patch.thread !== undefined ? { thread: patch.thread } : {}),
    }
    if (patch.glosses !== undefined) {
      if (patch.glosses.length) nextA.glosses = patch.glosses
      else delete nextA.glosses
    }
    if (patch.primaryGlossId !== undefined) {
      if (patch.primaryGlossId) nextA.primaryGlossId = patch.primaryGlossId
      else delete nextA.primaryGlossId
    }
    if (patch.firstGlossId !== undefined) {
      if (patch.firstGlossId) nextA.firstGlossId = patch.firstGlossId
      else delete nextA.firstGlossId
    }
    if (patch.global !== undefined) {
      if (patch.global) nextA.global = true
      else delete nextA.global
    }
    if (patch.anchor !== undefined) nextA.anchor = patch.anchor
    if (patch.localAnchor !== undefined) {
      if (patch.localAnchor) nextA.localAnchor = patch.localAnchor
      else delete nextA.localAnchor
    }
    if (patch.style === null) delete nextA.style
    else if (patch.style !== undefined) nextA.style = patch.style
    return nextA
  })
  return replaceNodeAnnotations(store, nodeId, next)
}

/** Delete the specified annotation; do not bulk-delete every annotation of the same term by term */
export function removeAnnotation(store: LearnStore, nodeId: string, annotationId: string): LearnStore {
  const rec = getNode(store, nodeId)
  if (rec?.kind !== 'doc' && rec?.kind !== 'web' && rec?.kind !== 'file') return store
  const target = findAnnotationById(annotationsOfNode(store, nodeId), annotationId)
  if (!target) return store
  return removeNodeAnnotation(store, nodeId, target.id ?? annotationId)
}

export function goalSubtreeIds(store: LearnStore, goalId: string): Set<string> {
  return new Set(getAllNodes(store).filter((n) => n.goalId === goalId).map((n) => n.id))
}

export function ensureConversation(store: LearnStore, goalId: string): { store: LearnStore; conversationId: string } {
  const displayed = resolveDisplayedConversation(store, goalId)
  if (displayed) return { store, conversationId: displayed }
  const { store: next, conversation } = addConversation(store, goalId)
  return { store: next, conversationId: conversation.id }
}

export function touchNode(store: LearnStore, id: string, now = Date.now()): LearnStore {
  const rec = getNode(store, id)
  if (rec?.kind !== 'doc') return store
  const r = updateNodeInStore(store, id, { data: { ...rec.data, lastStudiedAt: now } })
  return r.ok ? r.store : store
}


