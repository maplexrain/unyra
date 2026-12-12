/**
 * 只读视图：把 V4 节点投影成 `KnowledgeNode` 只读 DTO，供尚未改签名的
 * 业务/UI 代码继续按字段读取。
 *
 * **只读派生**：不读写任何旧分池；`notes` / `superdocs` / `outline` 都是现从子节点与图中取。
 * 写入仍必须经 storeOps；本文件不承担任何持久化职责。
 */
import type { KnowledgeNode, LearnStore, OutlineDoc, NoteFile, SuperDocFile, NoteFormat } from '../types'
import { getChildren, getAllNodes, getNode, getOutlineOfDoc, getParent } from './selectors'
import { examsOfNodeInStore } from './examOps'
import { createNodeInStore, deleteNodeInStore, patchNodeDataInStore, updateNodeInStore } from './storeOps'
import type { NodeRecord } from './types'
import type { Annotation } from '../types/node'
import type { FileOcrCache } from './model'
import { annotationsOfNode, replaceNodeAnnotations } from '../knowledgeAnnotations'

export function normalizeKey(title: string): string {
  return title.trim().toLowerCase().replace(/[\s\u3000]+/g, '')
}

export function viewOf(store: LearnStore, rec: NodeRecord): KnowledgeNode {
  const doc = rec.kind === 'doc' ? (rec as NodeRecord<'doc'>).data : null
  const outline = rec.kind === 'doc' ? getOutlineOfDoc(store, rec.id) : undefined
  return {
    id: rec.id,
    title: rec.title,
    key: rec.legacyKey ?? normalizeKey(rec.title),
    description: doc?.description ?? '',
    docs: { teaching: doc?.teaching ?? '' },
    ...(doc?.notepads ? { notepads: doc.notepads as never } : {}),
    ...(doc?.aiqaChats ? { aiqaChats: doc.aiqaChats as never } : {}),
    notes: getChildren(store, rec.id, 'note').map((n) => ({
      id: n.id,
      name: n.title,
      content: n.data.content,
      ...(n.data.format ? { format: n.data.format as never } : {}),
      ...(n.data.summary ? { summary: n.data.summary } : {}),
      createdAt: n.createdAt,
      updatedAt: n.updatedAt,
    })),
    superdocs: getChildren(store, rec.id, 'superdoc').map((s) => ({
      id: s.id,
      name: s.title,
      html: s.data.html,
      createdAt: s.createdAt,
      updatedAt: s.updatedAt,
    })),
    ...(outline
      ? {
          outline: {
            intro: outline.data.intro,
            children: outline.data.children.map((c) => ({ ...c })),
            ...(outline.data.guide ? { guide: outline.data.guide } : {}),
            updatedAt: outline.updatedAt,
          } as OutlineDoc,
        }
      : {}),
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

/** 只读投影：旧形状节点上的笔记（= V4 笔记子节点）。 */
export function notesOf(node: KnowledgeNode): NoteFile[] {
  return node.notes ?? []
}

/** 只读投影：旧形状节点上的超级文档（= V4 超级文档子节点）。 */
export function superDocsOf(node: KnowledgeNode): SuperDocFile[] {
  return node.superdocs ?? []
}

/** 某文档节点下的试卷（V4 试卷子节点投影为旧 `Exam`）。 */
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
 * 清掉节点的新节点标记：只改这个布尔值，不碰正文、标题与 updatedAt。
 * 旧节点没有这个字段，视为已经看过；重复调用返回原 store。
 */
export function markNodeSeenInStore(store: LearnStore, id: string): LearnStore {
  const rec = getNode(store, id)
  if (!rec?.isNew) return store
  return { ...store, nodes: { ...store.nodes, [id]: { ...rec, isNew: false } } }
}

/**
 * 把节点从「最近打开」里拿掉：只清掉 lastStudiedAt，节点本身、正文与关系都不动。
 * 0 和「没打开过」在 recentOpens 里等价；下次真正打开时 touchNode 会重新写入时间。
 */
export function forgetRecentNode(store: LearnStore, id: string): LearnStore {
  const rec = getNode(store, id)
  if (rec?.kind !== 'doc') return store
  const r = updateNodeInStore(store, id, { data: { ...rec.data, lastStudiedAt: 0 } })
  return r.ok ? r.store : store
}

export function createNote(
  store: LearnStore,
  nodeId: string,
  name?: string,
  format?: NoteFormat,
): { store: LearnStore; name: string | null } {
  const host = getNode(store, nodeId)
  if (!host) return { store, name: null }
  const used = new Set(getChildren(store, nodeId, 'note').map((n) => n.title))
  let title = name?.trim() || '笔记'
  if (used.has(title)) {
    let i = 2
    while (used.has(`${title} ${i}`)) i++
    title = `${title} ${i}`
  }
  const r = createNodeInStore(store, {
    kind: 'note',
    goalId: host.goalId,
    parentId: host.id,
    title,
    data: { content: '', ...(format ? { format } : {}) },
  })
  return r.ok ? { store: r.store, name: title } : { store, name: null }
}

export function renameNoteFile(
  store: LearnStore,
  nodeId: string,
  from: string,
  to: string,
): { store: LearnStore; name: string | null } {
  const host = getNode(store, nodeId)
  if (!host) return { store, name: null }
  const target = getChildren(store, nodeId, 'note').find((n) => n.title === from)
  if (!target) return { store, name: null }
  const trimmed = to.trim()
  if (!trimmed) return { store, name: null }
  const r = updateNodeInStore(store, target.id, { title: trimmed })
  return r.ok ? { store: r.store, name: trimmed } : { store, name: null }
}

export function deleteNote(store: LearnStore, nodeId: string, name: string): LearnStore {
  const target = getChildren(store, nodeId, 'note').find((n) => n.title === name)
  if (!target) return store
  const r = deleteNodeInStore(store, target.id)
  return r.ok ? r.store : store
}

export function noteById(store: LearnStore, noteId: string): NoteFile | null {
  const rec = getNode(store, noteId)
  if (rec?.kind !== 'note') return null
  const note = rec as NodeRecord<'note'>
  return {
    id: note.id,
    name: note.title,
    content: note.data.content,
    ...(note.data.format ? { format: note.data.format as never } : {}),
    ...(note.data.summary ? { summary: note.data.summary } : {}),
    createdAt: note.createdAt,
    updatedAt: note.updatedAt,
  }
}

export function writeNoteSummary(store: LearnStore, noteId: string, summary: string): LearnStore | null {
  const clean = summary.trim()
  const rec = getNode(store, noteId)
  if (!clean || rec?.kind !== 'note') return null
  const note = rec as NodeRecord<'note'>
  // 注脚是派生内容，不改动笔记自身的 updatedAt（与文档编辑同一纪律）
  return { ...store, nodes: { ...store.nodes, [noteId]: { ...note, data: { ...note.data, summary: clean } } } }
}

export function setNoteFormat(store: LearnStore, nodeId: string, name: string, format: NoteFormat): LearnStore {
  const host = getNode(store, nodeId)
  const target = getChildren(store, nodeId, 'note').find((n) => n.title === name)
  if (!host || !target) return store
  const note = target as NodeRecord<'note'>
  const r = patchNodeDataInStore(store, target.id, 'note', { ...note.data, format })
  return r.ok ? r.store : store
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
  if (rec?.kind !== 'file') return { error: `找不到 ID 为「${id}」的文件节点` }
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
 * 网页节点回写：标题 / logo / 截图 / 正文快照。
 *
 * 这里**没有 url**：网页绑定后地址不可改（规则在 kinds/web 的 validateUpdate，
 * 不靠调用方自觉）。想换一页就新建一张卡。
 */
export function updateWebNode(
  store: LearnStore,
  id: string,
  patch: {
    title?: string
    titleCustomized?: boolean
    /**
     * 只在**待绑定**（原本 url 为空）的卡上允许写一次：从顶部节点列表拖出来的网页卡
     * 就是先没地址，地址由卡面那条输入框写进来。规则本身在 kinds/web 的 validateUpdate。
     */
    url?: string
    icon?: string
    shot?: string
    shotAspect?: number
    shotAt?: number
    cachedContent?: string
    cachedAt?: number
    /** 页内标注整批替换（与文档页同一口径，见 learn/types 的 Annotation） */
    annotations?: Annotation[]
  },
): { store: LearnStore; entity: unknown } | { error: string } {
  const rec = getNode(store, id)
  if (rec?.kind !== 'web') return { error: `找不到 ID 为「${id}」的网页节点` }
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






