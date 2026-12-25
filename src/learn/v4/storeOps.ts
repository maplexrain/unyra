/**
 * V4 write facade (permanent module).
 *
 * The UI only mutates the graph through here: inputs and return values are spoken in the
 * final V4 types (NodeRecord / NodeEdge / NodeKind); internally it runs the pure operators in
 * `v4/ops` and projects the result back onto the current LearnStore via `applyGraph`. The
 * write path is uniform: pure operator produces a V4GraphSlice → `applyGraph` projects it
 * back onto the LearnStore.
 */

import type { LearnStore } from '../types'
import { isRecord } from '../../lib/guards'
import { applyGraph, graphOf } from './storeGraph'
import { getGoalDocNodes, getNode, getNodeOfKind } from './selectors'
import { deleteGoalInStore } from './goalOps'
import { allStoredTabs, closeIds, dropTabs, retargetTabRef, withOwners } from '../groups'
import { tabKey, tabNodeId } from '../tabs'
import { retargetStaticRefs } from '../static/location'
import { createNode, deleteNode, linkNodes, unlinkNodes, updateNode, type CreateNodeInput } from './ops'
import type { ExamAttempt } from '../exam/types'
import type { Exam } from '../exam'
import { attemptFromAttemptDoc, buildAttemptDoc } from '../exam/attemptDoc'
import { attemptNodesOf, saveAttemptDocInStore, writeAttemptHtml } from './attemptNodes'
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


/**
 * Compatibility for the old `data.annotations` shape (still used by agent workflows /
 * external callers). Extracts the annotations out of the node data and hands them to the
 * knowledge base; the node keeps only annotationIds.
 */
function takeLegacyAnnotations(data: unknown): { data: unknown; annotations?: Annotation[] } {
  if (!isRecord(data) || !Array.isArray(data.annotations)) return { data }
  const { annotations, ...rest } = data
  return { data: rest, annotations: sanitizeAnnotationList(annotations) }
}

/** Project back the slice produced by the whole-graph operator (canvas channel); the UI only gets the new store through storeOps */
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
   * Nodes first: only delete a goal when "this id is not a node in the graph but a goal".
   * In legacy data a goal id once collided with its root document id (the same string was
   * reused during migration); checking the goal first turns "delete this card" into "delete
   * the whole course" — exactly the source of "delete one node, other nodes disappear too".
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
   * Deleting a node is not just "pick one card out of the graph": tabs and activeNodeId may
   * still point at it. Outline / structure tabs in particular hang on this node — node gone
   * but tab still open, and opening it shows an empty canvas, looking like "the whole topology
   * blew up". Goal deletion already has this cleanup (see deleteGoalInStore); node deletion
   * must do the same: close every tab referencing it (the active tab falls back to another
   * tab in the same group), and if the active node is this one, fall back to the goal's root
   * document (on goal deletion the root anchor has already moved to a sibling document).
   */
  const deletedGoalId = store.nodes[id]?.goalId

  /*
   * Structure / outline tabs are **goal-level views** that only borrow one node as an anchor.
   * When the anchor document is deleted, the whole structure page must not be closed: while
   * still in the same goal, retarget the tab to the goal anchor with `nodeId = goalId` (the
   * goal itself is the view container), and the page keeps drawing the remaining graph. Tabs
   * that truly belong to the node — boards, notes, superdocs — are closed.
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

/** Directly replace a node's data (a dedicated update that bypasses type validation: attempts, video bindings, classroom decks, etc.) */
export function patchNodeDataInStore<K extends NodeKind>(
  store: LearnStore,
  id: string,
  kind: K,
  data: NodeRecord<K>['data'],
): StoreWriteResult<{ node: NodeRecord<K> }> {
  const state = sliceOf(store)
  const node = state.nodes[id]
  if (!node || node.kind !== kind) return fail(`Node ${id} is not a ${kind}`)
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
  if (!node) return fail(`Exam ${examId} does not exist`)
  const examData =
    node.kind === 'exam'
      ? (node as NodeRecord<'exam'>).data
      : node.kind === 'file'
        ? (node as NodeRecord<'file'>).data.exam
        : undefined
  if (!examData) return fail(`Exam ${examId} has no paper cache yet`)

  /*
   * Open-book papers keep an in-progress answer as a **draft on the paper node** instead of
   * creating an attempt-record node: leaving the exam used to leave behind a record the user
   * never handed in. Only an open-book `submitted` attempt becomes a real record node; an
   * abandoned one is removed from the paper. Closed-book exams keep the record-per-attempt path.
   */
  const livesOnPaper = examData.examKind === 'openbook' && attempt.status !== 'submitted'
  if (livesOnPaper) {
    const rest = examData.attempts.filter((a) => a.id !== attempt.id)
    const answers = attempt.status === 'abandoned' ? rest : [...rest, attempt]
    const live = store.nodes[examId]
    if (!live) return fail(`Exam ${examId} does not exist`)
    const r =
      live.kind === 'exam'
        ? patchNodeDataInStore(store, examId, 'exam', {
            ...(live as NodeRecord<'exam'>).data,
            attempts: answers,
          })
        : patchNodeDataInStore(store, examId, 'file', {
            ...(live as NodeRecord<'file'>).data,
            exam: { ...examData, attempts: answers },
          })
    if (!r.ok) return fail(r.error)
    return {
      ok: true,
      store: r.store,
      node: {
        ...(r.node as unknown as NodeRecord<'exam'>),
        kind: 'exam',
        data: { ...examData, attempts: answers },
      } as NodeRecord<'exam'>,
    }
  }

  // One attempt = one HTML node under the exam node; the exam node itself no longer stores attempt content.
  const paper: Exam = {
    id: examId,
    nodeId: '',
    goalId: node.goalId ?? '',
    title: node.title,
    kind: examData.examKind,
    level: examData.level,
    minutes: examData.minutes,
    questions: examData.questions,
    createdAt: node.createdAt,
    attempts: [],
  }
  const doc = buildAttemptDoc(paper, attempt)

  // In legacy data attempts still hang on the exam node: on one write, migrate them one by one into attempt nodes, after which they are no longer read back
  let base = store
  for (const legacy of examData.attempts) {
    if (legacy.id === attempt.id) continue
    const migrated = saveAttemptDocInStore(base, buildAttemptDoc(paper, legacy), examId)
    if (migrated.ok) base = migrated.store
  }

  const saved = saveAttemptDocInStore(base, doc, examId)
  if (!saved.ok) return fail(saved.error)

  const count = attemptNodesOf(saved.store, examId).length
  const nextStore = saved.store
  const live = nextStore.nodes[examId]
  if (!live) return fail(`Exam ${examId} not found`)
  const r =
    live.kind === 'exam'
      ? patchNodeDataInStore(nextStore, examId, 'exam', { ...(live as NodeRecord<'exam'>).data, attempts: [] })
      : patchNodeDataInStore(nextStore, examId, 'file', {
          ...(live as NodeRecord<'file'>).data,
          exam: { ...examData, attempts: [] },
          viewerMeta: {
            ...((live as NodeRecord<'file'>).data.viewerMeta ?? {}),
            questions: examData.questions.length,
            attempts: count,
          },
        })
  if (!r.ok) return fail(r.error)

  // HTML is the render result of the document tree: node data lands first (readable), the on-disk file refreshes after (failure only warns)
  void writeAttemptHtml(r.store, saved.node, doc).catch((err) => {
    console.warn('[exam] Failed to persist attempt record:', err)
  })

  return {
    ok: true,
    store: r.store,
    node: {
      ...(r.node as unknown as NodeRecord<'exam'>),
      kind: 'exam',
      data: { ...examData, attempts: [attemptFromAttemptDoc(doc)] },
    } as NodeRecord<'exam'>,
  }
}

/** Compatibility wrapper: on write failure returns the current store as-is (no observable change, no modification). */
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
  if (!node || node.kind !== 'video') return fail(`Video node ${videoNodeId} does not exist`)
  return patchNodeDataInStore(store, videoNodeId, 'video', { ...node.data, videoId })
}

/** Confirm the video source: the resource record has already been created by the caller; this only persists the video node binding and display fields. */
export function confirmVideoNodeInStore(
  store: LearnStore,
  videoNodeId: string,
  info: { videoId?: string | null; input: string; title?: string },
): StoreWriteResult<{ node: NodeRecord<'video'> }> {
  const node = getNodeOfKind(store, videoNodeId, 'video')
  if (!node) return fail(`This video node no longer exists`)
  const clean = info.input.trim()
  if (!clean) return fail('Video id cannot be empty')
  const title = node.data.titleCustomized ? node.title : (info.title || node.title || clean.slice(0, 60) || 'Video')
  const res = updateNodeInStore(store, videoNodeId, {
    ...(title !== node.title ? { title } : {}),
    data: { ...node.data, videoId: info.videoId ?? node.data.videoId, input: clean, confirmed: true },
  })
  if (!res.ok) return res
  return { ok: true, store: res.store, node: res.node as NodeRecord<'video'> }
}

/**
 * `moji:learn` link landing: jump to an existing same-name document; otherwise ensure a
 * same-name child document exists under the host document.
 *
 * Chapters in a roadmap document are only learn entries, nodes are not pre-built; on click the
 * landing node is filled in here, then "lecture" generates the body. Goal-item key / slot are
 * kept only for migration-period compatibility and are no longer produced here.
 */
export function alignConceptInStore(
  store: LearnStore,
  hostId: string,
  term: string,
  hint?: string,
): StoreWriteResult<{ nodeId: string; createdDoc: boolean; entryTitle: string }> {
  const host = getNode(store, hostId)
  if (!host || host.kind !== 'doc') return fail('Host document does not exist')
  const title = term.trim()
  if (!title) return fail('Concept name cannot be empty')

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




