/**
 * V4 写入门面（永久模块）。
 *
 * UI 只从这里改图：入参与返回值都按 V4 终态类型说（NodeRecord / NodeEdge / NodeKind），
 * 内部走 `v4/ops` 的纯算子，再用 `applyV4SliceToStore` 回投到当前 LearnStore。
 * 写路径统一为：纯算子产出 V4GraphSlice → `applyGraph` 回投 LearnStore。
 */

import type { LearnStore } from '../types'
import { applyGraph, graphOf } from './storeGraph'
import { getGoalDocNodes, getNode, getNodeOfKind } from './selectors'
import { deleteGoalInStore } from './goalOps'
import { allStoredTabs, closeIds, dropTabs, retargetTabRef, withOwners } from '../groups'
import { tabKey, tabNodeId } from '../tabs'
import { retargetStaticRefs } from '../static/location'
import { createNode, deleteNode, linkNodes, unlinkNodes, updateNode, type CreateNodeInput } from './ops'
import type { ExamAttempt } from '../exam/types'
import type { Annotation } from '../types/node'
import { replaceNodeAnnotations, sanitizeAnnotationList } from '../knowledgeAnnotations'
import type { DeleteUndoSnapshot, NodeKind, NodePatch, NodeRecord, ValidateCtx, V4GraphSlice } from './types'
import { deleteFileOfNode } from './fileNodeDelete'
export { createGoalInStore, deleteGoalInStore, renameGoalInStore, goalProgressInStore, goalNodeIds } from './goalOps'
export { ongoingAttemptInStore, findExamAttemptInStore, examsOfNodeInStore, latestExamOfNodeInStore, startExamAttemptInStore, submitExamAttemptInStore, abandonExamAttemptInStore, gradeExamAttemptInStore } from './examOps'

type Fail = { ok: false; error: string }

export type StoreWriteResult<T extends object = object> =
  | ({ ok: true; store: LearnStore } & T)
  | Fail

const fail = (error: string): Fail => ({ ok: false, error })
const commit = (store: LearnStore, state: V4GraphSlice): LearnStore => applyGraph(store, state)
const sliceOf = (store: LearnStore): V4GraphSlice => graphOf(store)

function isRecord(v: unknown): v is Record<string, unknown> {
  return !!v && typeof v === 'object' && !Array.isArray(v)
}

/**
 * 兼容旧的 `data.annotations` 写法（agent 工作流 / 外部调用还在用）。
 * 把注解从节点 data 里摘出来，交给知识库；节点只写 annotationIds。
 */
function takeLegacyAnnotations(data: unknown): { data: unknown; annotations?: Annotation[] } {
  if (!isRecord(data) || !Array.isArray(data.annotations)) return { data }
  const { annotations, ...rest } = data
  return { data: rest, annotations: sanitizeAnnotationList(annotations) }
}

/** 整图算子（画布通道）产出的切片回投；UI 只经 storeOps 拿到新 store */
export function commitGraphInStore(store: LearnStore, slice: V4GraphSlice): LearnStore {
  return commit(store, slice)
}

export function createNodeInStore(store: LearnStore, input: CreateNodeInput): StoreWriteResult<{ node: NodeRecord; diagnostics?: string[] }> {
  const legacy = takeLegacyAnnotations(input.data)
  const made = createNode(sliceOf(store), { ...input, data: legacy.data })
  if (!made.ok) return fail(made.error)
  let next = commit(store, made.state)
  if (legacy.annotations?.length) next = replaceNodeAnnotations(next, made.node.id, legacy.annotations)
  return {
    ok: true,
    store: next,
    node: next.nodes[made.node.id] ?? made.node,
    ...(made.diagnostics ? { diagnostics: made.diagnostics } : {}),
  }
}

export function updateNodeInStore(
  store: LearnStore,
  id: string,
  patch: NodePatch,
  ctx?: ValidateCtx,
): StoreWriteResult<{ node: NodeRecord; diagnostics?: string[] }> {
  const legacy = takeLegacyAnnotations(patch.data)
  const cleanPatch: NodePatch = { ...patch, ...(patch.data !== undefined ? { data: legacy.data } : {}) }
  const res = updateNode(sliceOf(store), id, cleanPatch, ctx)
  if (!res.ok) return fail(res.error)
  let next = retargetStaticRefs(commit(store, res.state))
  if (legacy.annotations) next = replaceNodeAnnotations(next, id, legacy.annotations)
  return {
    ok: true,
    store: next,
    node: next.nodes[id] ?? res.node,
    ...(res.diagnostics ? { diagnostics: res.diagnostics } : {}),
  }
}

export function deleteNodeInStore(store: LearnStore, id: string): StoreWriteResult<{ snapshot: DeleteUndoSnapshot }> {
  /*
   * 节点优先：只有「这个 id 在图里不是节点、却是一个目标」时才走删目标。
   * 历史数据里目标 id 与它的根文档 id 撞过（迁移时曾复用同一串），先判目标会把
   * 「删这张卡」变成「删整门课」——正是「删一个节点，别的节点跟着没了」的来源。
   */
  if (!store.nodes[id] && store.goals.some((g) => g.id === id)) {
    const snapshot: DeleteUndoSnapshot = { nodes: [], edges: [], positions: {}, rootFallbacks: [] }
    return { ok: true, store: deleteGoalInStore(store, id), snapshot }
  }
  const res = deleteNode(sliceOf(store), id)
  if (!res.ok) return fail(res.error)
  const deletedNode = store.nodes[id]
  const next = commit(store, res.state)
  if (deletedNode?.kind === 'file') void deleteFileOfNode(store, deletedNode)

  /*
   * 删节点不是「只从图里抠掉一张卡」：页签、activeNodeId 都可能还指着它。
   * 尤其大纲 / 结构页签挂在这个节点上——节点没了、页签还在，打开就是一块空白画布，
   * 看起来就像「整张拓扑图炸了」。目标删除已有这套收尾（见 deleteGoalInStore），
   * 节点删除同样要收：关掉所有引用它的页签（活动页签自动落到同格别的页签），
   * 活动节点若正是它，就落到目标的根文档（目标删除时已把根锚换到兄弟文档）。
   */
  const deletedGoalId = store.nodes[id]?.goalId

  /*
   * 结构 / 大纲页签是**目标级视图**，只借一个节点当锚。锚文档被删时不能把整张结构页关掉：
   * 还在同一个目标里，就把页签改成 `nodeId = goalId` 的目标锚（目标本身就是视图容器），
   * 页面继续画剩下的图。板书 / 笔记 / 超级文档等真正属于该节点的页签则关掉。
   */
  let docArea = next.docArea
  const doomedTabs: string[] = []
  const retargetTo = deletedGoalId
    ? { kind: 'outline' as const, nodeId: deletedGoalId, goalId: deletedGoalId }
    : null
  const retargetId = retargetTo ? tabKey(retargetTo) : null
  const alreadyHasRetarget = retargetId
    ? allStoredTabs(next.docArea).some((t) => t.id === retargetId)
    : false

  for (const tab of allStoredTabs(next.docArea)) {
    if (tabNodeId(tab.ref) !== id) continue
    if (
      tab.ref.kind === 'outline' &&
      retargetTo &&
      retargetId &&
      !alreadyHasRetarget &&
      tab.ref.goalId === deletedGoalId
    ) {
      docArea = retargetTabRef(docArea, tab.ref, retargetTo)
      continue
    }
    doomedTabs.push(tab.id)
  }
  if (doomedTabs.length) {
    docArea = withOwners(closeIds(docArea, doomedTabs), dropTabs(store.docArea.tabOwners ?? {}, doomedTabs))
  }

  const activeNodeId = store.activeNodeId === id ? null : store.activeNodeId

  return {
    ok: true,
    store: { ...next, docArea, activeNodeId },
    snapshot: res.snapshot,
  }
}

export function linkNodesInStore(store: LearnStore, from: string, to: string): StoreWriteResult {
  const res = linkNodes(sliceOf(store), from, to)
  if (!res.ok) return fail(res.error)
  return { ok: true, store: commit(store, res.state) }
}

export function unlinkNodesInStore(store: LearnStore, from: string, to: string): StoreWriteResult {
  const state = sliceOf(store)
  const next = unlinkNodes(state, from, to)
  return next === state ? { ok: true, store } : { ok: true, store: commit(store, next) }
}

/** 直接替换某个节点的 data（绕过类型校验的专属更新：作答、视频绑定、课堂课件等） */
export function patchNodeDataInStore<K extends NodeKind>(
  store: LearnStore,
  id: string,
  kind: K,
  data: NodeRecord<K>['data'],
): StoreWriteResult<{ node: NodeRecord<K> }> {
  const state = sliceOf(store)
  const node = state.nodes[id]
  if (!node || node.kind !== kind) return fail(`节点 ${id} 不是 ${kind}`)
  const legacy = takeLegacyAnnotations(data)
  const next: NodeRecord<K> = { ...(node as NodeRecord<K>), data: legacy.data as NodeRecord<K>['data'], updatedAt: Date.now() }
  let nextStore = commit(store, { ...state, nodes: { ...state.nodes, [id]: next } })
  if (legacy.annotations) nextStore = replaceNodeAnnotations(nextStore, id, legacy.annotations)
  return {
    ok: true,
    store: nextStore,
    node: (nextStore.nodes[id] ?? next) as NodeRecord<K>,
  }
}

export function appendExamAttemptInStore(
  store: LearnStore,
  examId: string,
  attempt: ExamAttempt,
): StoreWriteResult<{ node: NodeRecord<'exam'> }> {
  const node = sliceOf(store).nodes[examId]
  if (!node) return fail(`试卷 ${examId} 不存在`)
  if (node.kind === 'exam') {
    const examNode = node as NodeRecord<'exam'>
    const attempts = examNode.data.attempts.some((a) => a.id === attempt.id)
      ? examNode.data.attempts.map((a) => (a.id === attempt.id ? attempt : a))
      : [...examNode.data.attempts, attempt]
    return patchNodeDataInStore(store, examId, 'exam', { ...examNode.data, attempts })
  }
  if (node.kind === 'file') {
    const fileNode = node as NodeRecord<'file'>
    if (fileNode.data.viewer !== 'exam') return fail(`试卷 ${examId} 不存在`)
    const prev = fileNode.data.exam
    if (!prev) return fail(`试卷 ${examId} 还没有卷面缓存`)
    const attempts = prev.attempts.some((a) => a.id === attempt.id)
      ? prev.attempts.map((a) => (a.id === attempt.id ? attempt : a))
      : [...prev.attempts, attempt]
    const next = {
      ...fileNode.data,
      exam: { ...prev, attempts },
      viewerMeta: {
        ...(fileNode.data.viewerMeta ?? {}),
        questions: prev.questions.length,
        attempts: attempts.length,
      },
    }
    const r = patchNodeDataInStore(store, examId, 'file', next)
    if (!r.ok) return fail(r.error)
    return {
      ok: true,
      store: r.store,
      node: {
        ...(r.node as unknown as NodeRecord<'exam'>),
        kind: 'exam',
        data: next.exam,
      } as NodeRecord<'exam'>,
    }
  }
  return fail(`试卷 ${examId} 不存在`)
}

/** 兼容式包装：写失败时原样返回当前 store（观察不到就不改）。 */
export function upsertExamAttemptInStore(store: LearnStore, examId: string, attempt: ExamAttempt): LearnStore {
  const r = appendExamAttemptInStore(store, examId, attempt)
  return r.ok ? r.store : store
}

export function setVideoBindingInStore(
  store: LearnStore,
  videoNodeId: string,
  videoId: string | null,
): StoreWriteResult<{ node: NodeRecord<'video'> }> {
  const node = sliceOf(store).nodes[videoNodeId] as NodeRecord<'video'> | undefined
  if (!node || node.kind !== 'video') return fail(`视频节点 ${videoNodeId} 不存在`)
  return patchNodeDataInStore(store, videoNodeId, 'video', { ...node.data, videoId })
}

/** 确认视频来源：资源记录已由调用方创建，这里只落视频节点绑定与展示字段。 */
export function confirmVideoNodeInStore(
  store: LearnStore,
  videoNodeId: string,
  info: { videoId?: string | null; input: string; title?: string },
): StoreWriteResult<{ node: NodeRecord<'video'> }> {
  const node = getNodeOfKind(store, videoNodeId, 'video')
  if (!node) return fail('这个视频节点已经不在了')
  const clean = info.input.trim()
  if (!clean) return fail('视频标识不能为空')
  const title = node.data.titleCustomized ? node.title : (info.title || node.title || clean.slice(0, 60) || '视频')
  const res = updateNodeInStore(store, videoNodeId, {
    ...(title !== node.title ? { title } : {}),
    data: { ...node.data, videoId: info.videoId ?? node.data.videoId, input: clean, confirmed: true },
  })
  if (!res.ok) return res
  return { ok: true, store: res.store, node: res.node as NodeRecord<'video'> }
}

/**
 * `moji:learn` 链接落点：已有同名文档就跳到它；没有才确保宿主文档下有一张同名子文档。
 *
 * 路线文档里的章节只是 learn 入口，不预建节点；点击时才在这里补出落地节点，
 * 再交给「开讲」生成正文。目标项 key / 槽位只剩迁移期兼容，不再由这里产生。
 */
export function alignConceptInStore(
  store: LearnStore,
  hostId: string,
  term: string,
  hint?: string,
): StoreWriteResult<{ nodeId: string; createdDoc: boolean; entryTitle: string }> {
  const host = getNode(store, hostId)
  if (!host || host.kind !== 'doc') return fail('宿主文档不存在')
  const title = term.trim()
  if (!title) return fail('概念名不能为空')

  const existing = getGoalDocNodes(store, host.goalId).find((n) => n.id !== hostId && n.title === title)
  if (existing) {
    return { ok: true, store, nodeId: existing.id, createdDoc: false, entryTitle: title }
  }

  const made = createNodeInStore(store, {
    kind: 'doc',
    goalId: host.goalId,
    title,
    parentId: hostId,
    data: { teaching: '', description: hint ?? '', status: 'learning', annotationIds: [], origin: 'ai' },
  })
  if (!made.ok) return made
  return { ok: true, store: made.store, nodeId: made.node.id, createdDoc: true, entryTitle: title }
}




