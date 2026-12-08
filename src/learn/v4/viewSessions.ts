/**
 * 只读视图（会话 / 大纲部分）：把 V4 图投影成 UI 仍在使用的视图形状；
 * 写入一律经 storeOps。
 */
import type { KnowledgeNode, LearnStore, OutlineDoc, OutlineEntry, AnnotationStyle, AnnotationTurn } from '../types'
import type { OutlineEntityView } from './viewTypes'
import { outlineUuid } from '../outlineId'
import { getAllNodes, getNode, getParent } from './selectors'
import { patchNodeDataInStore, updateNodeInStore } from './storeOps'
import type { NodeRecord } from './types'
import { annotationKey, createAnnotation, findAnnotationById, type AnnotationInput } from '../annotationModel'

type Conversation = LearnStore['conversations'][number]
import { normalizeKey, nodesOf, viewOf } from './view'

export function conversationById(store: LearnStore, id: string): Conversation | undefined {
  return store.conversations.find((c) => c.id === id)
}

export function outlineByMember(
  store: LearnStore,
  uuid: string,
): { kind: 'attached'; uuid: string; docId: string; doc: KnowledgeNode; outline: OutlineDoc | null } | { kind: 'free'; uuid: string; entity: OutlineEntityView } | null {
  const raw = uuid.startsWith('o:') ? uuid.slice(2) : uuid
  if (!raw) return null
  const rec = getNode(store, 'o:' + raw) ?? getNode(store, raw)
  if (rec?.kind === 'doc') {
    const doc = viewOf(store, rec)
    return { kind: 'attached', uuid: outlineUuid(rec.id), docId: rec.id, doc, outline: doc.outline ?? null }
  }
  const entity = rec?.kind === 'outline' ? rec as NodeRecord<'outline'> : undefined
  if (entity) {
    const host = getParent(store, entity.id)
    if (host?.kind === 'doc' && entity.id === 'o:' + host.id) {
      const doc = viewOf(store, host)
      return { kind: 'attached', uuid: outlineUuid(host.id), docId: host.id, doc, outline: doc.outline ?? null }
    }
    const outline = entity as NodeRecord<'outline'>
    return {
      kind: 'free',
      uuid: outlineUuid(outline.id),
      entity: {
        id: outline.id,
        goalId: outline.goalId,
        title: outline.title,
        intro: outline.data.intro,
        children: outline.data.children,
        ...(outline.data.guide ? { guide: outline.data.guide } : {}),
        createdAt: outline.createdAt,
        updatedAt: outline.updatedAt,
      },
    }
  }
  return null
}

export function outlineEntryKey(entry: OutlineEntry): string {
  return entry.key || normalizeKey(entry.title || '')
}

export function outlineChildNodeOf(store: LearnStore, node: KnowledgeNode, entry: OutlineEntry): KnowledgeNode | null {
  return nodesOf(store).find((n) => n.goalId === node.goalId && n.key === entry.key) ?? null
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
 * 写一条标注。
 *
 * 位置必须由调用方给出 `anchor`；store 不再根据 `term` 猜位置，也不再用
 * `term` 做 upsert。`id` 相同的输入是「更新这条」，否则一律追加一条新记录。
 */
export function addAnnotation(
  store: LearnStore,
  nodeId: string,
  input: AnnotationInput,
): LearnStore {
  const rec = getNode(store, nodeId)
  // 网页卡与文档卡共用 annotations 口径（网页页内标注也走这条路）
  if (rec?.kind !== 'doc' && rec?.kind !== 'web') return store
  const term = input.term.trim()
  if (!term) return store
  if (input.kind !== 'note' && !input.body.trim()) return store
  const doc = rec as NodeRecord<'doc' | 'web'>
  const list = doc.data.annotations ?? []
  const entry = createAnnotation({ ...input, term })
  const index = list.findIndex((a) => a.id === entry.id || annotationKey(a) === `id:${entry.id}`)
  const next =
    index >= 0
      ? list.map((a, i) => (i === index ? { ...a, ...entry } : a))
      : [...list, entry]
  const r = patchNodeDataInStore(store, nodeId, doc.kind, { ...doc.data, annotations: next } as never)
  return r.ok ? r.store : store
}

/** 只改释义正文 / 追问记录 / 样式：身份、位置不动 */
export function updateAnnotation(
  store: LearnStore,
  nodeId: string,
  annotationId: string,
  patch: { body?: string; thread?: AnnotationTurn[]; style?: AnnotationStyle | null },
): LearnStore {
  const rec = getNode(store, nodeId)
  if (rec?.kind !== 'doc' && rec?.kind !== 'web') return store
  const doc = rec as NodeRecord<'doc' | 'web'>
  const list = doc.data.annotations ?? []
  const target = findAnnotationById(list, annotationId)
  if (!target) return store
  const targetKey = annotationKey(target)
  const next = list.map((a) => {
    if (annotationKey(a) !== targetKey) return a
    const nextA: typeof a = {
      ...a,
      ...(patch.body !== undefined ? { body: patch.body } : {}),
      ...(patch.thread !== undefined ? { thread: patch.thread } : {}),
    }
    if (patch.style === null) delete nextA.style
    else if (patch.style !== undefined) nextA.style = patch.style
    return nextA
  })
  const r = patchNodeDataInStore(store, nodeId, doc.kind, { ...doc.data, annotations: next } as never)
  return r.ok ? r.store : store
}

/** 删除指定的一条标注；不要再按 term 批量删除同词条的全部标注 */
export function removeAnnotation(store: LearnStore, nodeId: string, annotationId: string): LearnStore {
  const rec = getNode(store, nodeId)
  if (rec?.kind !== 'doc' && rec?.kind !== 'web') return store
  const doc = rec as NodeRecord<'doc' | 'web'>
  const target = findAnnotationById(doc.data.annotations ?? [], annotationId)
  if (!target) return store
  const targetKey = annotationKey(target)
  const r = patchNodeDataInStore(store, nodeId, doc.kind, {
    ...doc.data,
    annotations: (doc.data.annotations ?? []).filter((a) => annotationKey(a) !== targetKey),
  } as never)
  return r.ok ? r.store : store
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


