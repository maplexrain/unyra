/**
 * Read-only view: project V4 nodes into `KnowledgeNode` read-only DTOs, so business/UI
 * code whose signature has not yet changed can keep reading by field.
 *
 * **Read-only derivation**: reads and writes no legacy sub-pool; `notes` /
 * `superdocs` are fetched on demand from child nodes and the graph. Writes must still
 * go through storeOps; this file takes on no persistence responsibility.
 */
import type { KnowledgeNode, LearnStore, NoteFile, SuperDocFile, NoteFormat } from '../types'
import { getChildren, getAllNodes, getNode, getParent } from './selectors'
import { examsOfNodeInStore } from './examOps'
import { patchNodeDataInStore, updateNodeInStore } from './storeOps'
import type { NodeRecord } from './types'
import type { Annotation } from '../types/node'
import type { FileOcrCache } from './model'
import { annotationsOfNode, replaceNodeAnnotations } from '../knowledgeAnnotations'

export function normalizeKey(title: string): string {
  return title.trim().toLowerCase().replace(/[\s\u3000]+/g, '')
}

export function viewOf(store: LearnStore, rec: NodeRecord): KnowledgeNode {
  const doc = rec.kind === 'doc' ? (rec as NodeRecord<'doc'>).data : null
  return {
    id: rec.id,
    title: rec.title,
    key: rec.legacyKey ?? normalizeKey(rec.title),
    description: doc?.description ?? '',
    docs: { teaching: doc?.teaching ?? '' },
    ...(doc?.notepads ? { notepads: doc.notepads as never } : {}),
    ...(doc?.aiqaChats ? { aiqaChats: doc.aiqaChats as never } : {}),
    notes: [],
    superdocs: getChildren(store, rec.id, 'superdoc').map((s) => ({
      id: s.id,
      name: s.title,
      html: s.data.html,
      createdAt: s.createdAt,
      updatedAt: s.updatedAt,
    })),
    annotations: annotationsOfNode(store, rec.id) as never,
    ...(doc?.tint ? { tint: doc.tint } : {}),
    status: doc?.status ?? 'learning',
    ...(doc?.lastStudiedAt ? { lastStudiedAt: doc.lastStudiedAt } : {}),
    origin: doc?.origin ?? 'user',
    goalId: rec.goalId,
    createdAt: rec.createdAt,
    updatedAt: rec.updatedAt,
    ...(rec.tags?.length ? { tags: rec.tags } : {}),
    ...(rec.isNew ? { isNew: true } : {}),
  }
}

export function nodeById(store: LearnStore, id: string | null): KnowledgeNode | undefined {
  const rec = id ? getNode(store, id) : undefined
  return rec ? viewOf(store, rec) : undefined
}

export function ancestors(store: LearnStore, id: string): string[] {
  const seen = new Set<string>([id])
  const stack = [id]
  const out: string[] = []
  while (stack.length) {
    const cur = stack.pop() as string
    for (const p of getParentsId(store, cur)) {
      if (seen.has(p)) continue
      seen.add(p)
      out.push(p)
      stack.push(p)
    }
  }
  return out
}

function getParentsId(store: LearnStore, id: string): string[] {
  const parent = getParent(store, id)
  return parent ? [parent.id] : []
}

export function prereqIds(store: LearnStore, id: string): string[] {
  return getChildren(store, id).map((n) => n.id)
}

export function pathToRoot(store: LearnStore, rootId: string, nodeId: string): string[] | null {
  if (nodeId === rootId) return [rootId]
  const seen = new Set<string>([nodeId])
  let frontier: string[][] = [[nodeId]]
  while (frontier.length) {
    const next: string[][] = []
    for (const path of frontier) {
      const last = path[path.length - 1]
      const parent = getParent(store, last)
      if (parent?.id === rootId) return [rootId, ...path.slice().reverse()]
      if (parent && !seen.has(parent.id)) {
        seen.add(parent.id)
        next.push([...path, parent.id])
      }
    }
    frontier = next
  }
  return null
}

export function nodesOf(store: LearnStore): KnowledgeNode[] {
  return getAllNodes(store).map((n) => viewOf(store, n))
}

/** Read-only projection: note node already deleted, legacy fields always empty (content migrated to the .md file node under files). */
export function notesOf(_node: KnowledgeNode): NoteFile[] {
  return []
}

/** Read-only projection: superdoc on a legacy-shaped node (= V4 superdoc child node). */
export function superDocsOf(node: KnowledgeNode): SuperDocFile[] {
  return node.superdocs ?? []
}

/** Papers under a document node (V4 paper child node projected to legacy `Exam`). */
export function examsOfNode(store: LearnStore, nodeId: string): import('../exam').Exam[] {
  return examsOfNodeInStore(store, nodeId)
}

export * from './viewSessions'

export function touchNode(store: LearnStore, id: string, now = Date.now()): LearnStore {
  const rec = getNode(store, id)
  if (rec?.kind !== 'doc') return store
  const r = updateNodeInStore(store, id, { data: { ...rec.data, lastStudiedAt: now } })
  return r.ok ? r.store : store
}

/**
 * Clear a node's new-node marker: only this boolean changes; body, title, and
 * updatedAt are untouched. Legacy nodes have no this field and count as already seen;
 * repeated calls return the original store.
 */
export function markNodeSeenInStore(store: LearnStore, id: string): LearnStore {
  const rec = getNode(store, id)
  if (!rec?.isNew) return store
  return { ...store, nodes: { ...store.nodes, [id]: { ...rec, isNew: false } } }
}

/**
 * Remove a node from 'recently opened': only lastStudiedAt is cleared; the node
 * itself, body, and relations are untouched. 0 and 'never opened' are equivalent in
 * recentOpens; the next real open rewrites the time via touchNode.
 */
export function forgetRecentNode(store: LearnStore, id: string): LearnStore {
  const rec = getNode(store, id)
  if (rec?.kind !== 'doc') return store
  const r = updateNodeInStore(store, id, { data: { ...rec.data, lastStudiedAt: 0 } })
  return r.ok ? r.store : store
}

/** Note node already deleted: the legacy call returns an empty result, no note created. */
export function createNote(
  store: LearnStore,
  _nodeId: string,
  _name?: string,
  _format?: NoteFormat,
): { store: LearnStore; name: string | null } {
  return { store, name: null }
}

/** Note node already deleted: the legacy call returns an empty result. */
export function renameNoteFile(
  store: LearnStore,
  _nodeId: string,
  _from: string,
  _to: string,
): { store: LearnStore; name: string | null } {
  return { store, name: null }
}

/** Note node already deleted: the legacy call is an idempotent no-op. */
export function deleteNote(store: LearnStore, _nodeId: string, _name: string): LearnStore {
  return store
}

/** Note node already deleted: there is no longer a resolvable note entity. */
export function noteById(_store: LearnStore, _noteId: string): NoteFile | null {
  return null
}

/** Note node already deleted: there is no note summary left to write. */
export function writeNoteSummary(_store: LearnStore, _noteId: string, _summary: string): LearnStore | null {
  return null
}

/** Note node already deleted: the legacy call is an idempotent no-op. */
export function setNoteFormat(store: LearnStore, _nodeId: string, _name: string, _format: NoteFormat): LearnStore {
  return store
}

export function replaceQuestionImages(store: LearnStore, examId: string, images: Record<string, string>): LearnStore {
  if (!Object.keys(images).length) return store
  const rec = getNode(store, examId)
  if (rec?.kind !== 'exam') return store
  const exam = rec as NodeRecord<'exam'>
  const questions = exam.data.questions.map((q) => (images[q.id] !== undefined ? { ...q, image: images[q.id] } : q))
  const r = patchNodeDataInStore(store, examId, 'exam', { ...exam.data, questions })
  return r.ok ? r.store : store
}

export function updateFileNode(
  store: LearnStore,
  id: string,
  patch: {
    title?: string
    url?: string
    fileKind?: 'local' | 'web'
    sourcePath?: string
    annotations?: Annotation[]
    ocrCache?: FileOcrCache
    domFilter?: string
    pureMode?: boolean
    cachedContent?: string
    cachedAt?: number
    whitelist?: string[]
    blacklist?: string[]
    titleCustomized?: boolean
  },
): { store: LearnStore; entity: unknown } | { error: string } {
  const rec = getNode(store, id)
  if (rec?.kind !== 'file') return { error: `No file node with ID "${id}" was found` }
  const nextTitle = patch.title?.trim() || rec.title
  const data = {
    ...rec.data,
    ...(patch.url !== undefined ? { url: patch.url } : {}),
    ...(patch.fileKind !== undefined ? { fileKind: patch.fileKind } : {}),
    ...(patch.sourcePath !== undefined ? { sourcePath: patch.sourcePath } : {}),
    ...(patch.ocrCache !== undefined ? { ocrCache: patch.ocrCache } : {}),
    ...(patch.domFilter !== undefined ? { domFilter: patch.domFilter } : {}),
    ...(patch.pureMode !== undefined ? { pureMode: patch.pureMode } : {}),
    ...(patch.cachedContent !== undefined ? { cachedContent: patch.cachedContent } : {}),
    ...(patch.cachedAt !== undefined ? { cachedAt: patch.cachedAt } : {}),
    ...(patch.whitelist !== undefined ? { whitelist: patch.whitelist } : {}),
    ...(patch.blacklist !== undefined ? { blacklist: patch.blacklist } : {}),
    ...(patch.titleCustomized !== undefined ? { titleCustomized: patch.titleCustomized } : {}),
  }
  const r = updateNodeInStore(store, id, { title: nextTitle, data: data as never })
  if (!r.ok) return { error: r.error }
  const nextStore = patch.annotations !== undefined
    ? replaceNodeAnnotations(r.store, id, patch.annotations)
    : r.store
  return {
    store: nextStore,
    entity: {
      id,
      ...(nextStore.nodes[id]?.kind === 'file' ? (nextStore.nodes[id] as NodeRecord<'file'>).data : data),
      ...(patch.annotations !== undefined ? { annotations: annotationsOfNode(nextStore, id) } : {}),
    },
  }
}

/**
 * Web node write-back: title / logo / screenshot / body snapshot.
 *
 * There is **no url** here: once a web page is bound the address cannot change
 * (rule in kinds/web's validateUpdate, not relying on caller self-discipline). To
 * swap the page, create a new card.
 */
export function updateWebNode(
  store: LearnStore,
  id: string,
  patch: {
    title?: string
    titleCustomized?: boolean
    /*
     * Allow writing once only on a **pending-binding** card (originally url empty):
     * a web card dragged out of the top node list starts with no address; the address
     * is entered via the input box on the card. The rule itself is in
     * kinds/web's validateUpdate.
     */
    url?: string
    icon?: string
    shot?: string
    shotAspect?: number
    shotAt?: number
    cachedContent?: string
    cachedAt?: number
    /** In-page annotations replaced in batch (same convention as the document page, see learn/types's Annotation) */
    annotations?: Annotation[]
  },
): { store: LearnStore; entity: unknown } | { error: string } {
  const rec = getNode(store, id)
  if (rec?.kind !== 'web') return { error: `No web node with ID "${id}" was found` }
  const nextTitle = patch.title?.trim() || rec.title
  const data = {
    ...rec.data,
    ...(patch.url !== undefined ? { url: patch.url } : {}),
    ...(patch.titleCustomized !== undefined ? { titleCustomized: patch.titleCustomized } : {}),
    ...(patch.icon !== undefined ? { icon: patch.icon } : {}),
    ...(patch.shot !== undefined ? { shot: patch.shot } : {}),
    ...(patch.shotAspect !== undefined ? { shotAspect: patch.shotAspect } : {}),
    ...(patch.shotAt !== undefined ? { shotAt: patch.shotAt } : {}),
    ...(patch.cachedContent !== undefined ? { cachedContent: patch.cachedContent } : {}),
    ...(patch.cachedAt !== undefined ? { cachedAt: patch.cachedAt } : {}),
  }
  const r = updateNodeInStore(store, id, { title: nextTitle, data: data as never })
  if (!r.ok) return { error: r.error }
  const nextStore = patch.annotations !== undefined
    ? replaceNodeAnnotations(r.store, id, patch.annotations)
    : r.store
  return {
    store: nextStore,
    entity: {
      id,
      ...data,
      ...(patch.annotations !== undefined ? { annotations: annotationsOfNode(nextStore, id) } : {}),
    },
  }
}






