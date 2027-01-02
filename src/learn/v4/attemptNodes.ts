/**
 * Attempt record node: one HTML file node hung under the exam node.
 *
 * Basis (set by the user on 2026-12-15): **the exam node stores no attempt-related content
 * anymore**. One attempt is a standalone file — `files/…/*.html`; the node carries `attemptOf`
 * (which exam) + `attemptId`, and the document tree (see `exam/attemptDoc`) is cached in
 * `data.attemptDoc` for reading; the HTML is that tree's rendered result.
 *
 * Why both the cached tree and HTML are written: the tree is for programs (grading, explanation,
 * APIs), the HTML is for people (double-click opens a shareable attempt record). Both are
 * projections of the same data, aligned by the JSON embedded in the HTML.
 */
import type { LearnStore } from '../types'
import type { AttemptDoc } from '../exam/attemptDoc'
import { attemptDocToHtml } from '../exam/attemptDoc'
import type { FileData } from './model'
import type { NodeRecord, V4GraphSlice } from './types'
import { applyGraph, graphOf } from './storeGraph'
import { createNode, updateNode, type CreateNodeInput } from './ops'
import {
  arrayBufferToDataUrl,
  computeSha256,
  goalFilesDir,
  manifestIso,
  readGoalFilesManifest,
  writeGoalFilesManifest,
  type FileManifestEntry,
} from './fileOps'
import { writeUserBinary } from '../../lib/storage'
import { t } from '../../i18n'

/** An attempt node's id depends only on attemptId: the same attempt always lands on the same node */
export function attemptNodeId(attemptId: string): string {
  // Node id must be a bare path segment ([0-9a-zA-Z-]): underscores / colons in attemptId fold to hyphens
  return `att-${attemptId.replace(/[^0-9a-zA-Z-]+/g, '-')}`
}

function sliceOf(store: LearnStore): V4GraphSlice {
  return graphOf(store)
}

function attemptData(node: NodeRecord): FileData | null {
  if (node.kind !== 'file') return null
  const data = node.data as FileData
  return data?.attemptOf ? data : null
}

/** All attempt nodes under one exam (sorted by start time) */
export function attemptNodesOf(store: LearnStore, examId: string): Array<NodeRecord<'file'>> {
  const out: Array<NodeRecord<'file'>> = []
  for (const node of Object.values(store.nodes)) {
    const data = attemptData(node)
    if (data && data.attemptOf === examId) out.push(node as NodeRecord<'file'>)
  }
  return out.sort((a, b) => (a.data.attemptDoc?.startedAt ?? 0) - (b.data.attemptDoc?.startedAt ?? 0))
}

/** Attempt document trees under the exam (source of truth for read APIs) */
export function attemptDocsOf(store: LearnStore, examId: string): AttemptDoc[] {
  const docs: AttemptDoc[] = []
  for (const node of attemptNodesOf(store, examId)) {
    const doc = (node.data as FileData).attemptDoc
    if (doc) docs.push(doc)
  }
  return docs
}

/** Find an attempt node's document tree by attemptId */
export function attemptDocOf(store: LearnStore, attemptId: string): AttemptDoc | null {
  const node = store.nodes[attemptNodeId(attemptId)]
  const data = node ? attemptData(node) : null
  return data?.attemptDoc ?? null
}

export function attemptNodeOf(store: LearnStore, attemptId: string): NodeRecord<'file'> | null {
  const node = store.nodes[attemptNodeId(attemptId)]
  return (node && attemptData(node) ? (node as NodeRecord<'file'>) : null) ?? null
}

function attemptStem(title: string): string {
  return title
    .trim()
    .replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_')
    .replace(/\s+/g, ' ')
    .replace(/[. ]+$/g, '')
    .slice(0, 64)
}

/** Real HTML file name for an attempt record under a given exam title */
export function attemptFileName(examTitle: string, ordinal: number): string {
  return t('{0}-attempt-{1}.html', attemptStem(examTitle) || t('Untitled exam'), ordinal)
}

/** Node title shown on the card for an attempt record */
export function attemptNodeTitle(examTitle: string, ordinal: number): string {
  return t('{0} · Attempt {1}', examTitle, ordinal)
}

function fileNameOf(doc: AttemptDoc, ordinal: number): string {
  return attemptFileName(doc.title, ordinal)
}

/** Write the document tree's HTML to the file pointed to by the node URL (failure only warns: node data is already readable, the on-disk file can be rewritten) */
export async function writeAttemptHtml(store: LearnStore, node: NodeRecord<'file'>, doc: AttemptDoc): Promise<boolean> {
  const dir = goalFilesDir(store, node.goalId)
  const name = node.data.url.replace(/^@files\//i, '')
  if (!dir || !/^@files\//i.test(node.data.url)) {
    console.warn('[exam] Attempt record is outside the target files area; skipping disk write:', node.data.url)
    return false
  }
  const html = attemptDocToHtml(doc)
  const bytes = new TextEncoder().encode(html)
  const ok = await writeUserBinary(`${dir}/${name}`, arrayBufferToDataUrl(bytes, 'text/html'))
  if (!ok) {
    console.warn('[exam] Failed to write attempt record:', `${dir}/${name}`)
    return false
  }
  const manifest = await readGoalFilesManifest(store, node.goalId)
  const createdAt = Date.now()
  const entry: FileManifestEntry = {
    hash: await computeSha256(bytes),
    fileName: name,
    originalName: name,
    size: bytes.byteLength,
    createdAt,
    createdAtISO: manifestIso(createdAt),
  }
  const files = manifest.files.some((f) => f.fileName.toLowerCase() === name.toLowerCase())
    ? manifest.files.map((f) => (f.fileName.toLowerCase() === name.toLowerCase() ? entry : f))
    : [...manifest.files, entry]
  await writeGoalFilesManifest(store, node.goalId, { version: 1, files })
  return true
}

/**
 * Persist one attempt document tree: create under the exam node if absent, update in place otherwise.
 *
 * Writes node data only (sync, testable); the caller then refreshes the HTML to disk via `writeAttemptHtml`.
 */
export function saveAttemptDocInStore(
  store: LearnStore,
  doc: AttemptDoc,
  examNodeId: string,
): { ok: true; store: LearnStore; node: NodeRecord<'file'> } | { ok: false; error: string } {
  const id = attemptNodeId(doc.attemptId)
  const existing = store.nodes[id]
  const siblings = attemptNodesOf(store, doc.examId)
  const ordinal = (existing ? siblings.findIndex((n) => n.id === id) : siblings.length) + 1
  const payload: FileData = {
    fileKind: 'local',
    url:
      existing?.kind === 'file'
        ? (existing.data as FileData).url
        : `@files/${fileNameOf(doc, ordinal)}`,
    pathBound: true,
    attemptOf: doc.examId,
    attemptId: doc.attemptId,
    attemptDoc: doc,
  }
  const title = attemptNodeTitle(doc.title, ordinal)

  if (existing) {
    const res = updateNode(sliceOf(store), id, { data: payload, title })
    if (!res.ok) return { ok: false, error: res.error }
    const next = applyGraph(store, res.state)
    const node = next.nodes[id]
    return node ? { ok: true, store: next, node: node as NodeRecord<'file'> } : { ok: false, error: 'Attempt record was lost after being written' }
  }

  const input: CreateNodeInput = {
    id,
    kind: 'file',
    goalId: store.nodes[examNodeId]?.goalId ?? '',
    title,
    data: payload,
    parentId: examNodeId,
  }
  const made = createNode(sliceOf(store), input)
  if (!made.ok) return { ok: false, error: made.error }
  const next = applyGraph(store, made.state)
  return { ok: true, store: next, node: made.node as NodeRecord<'file'> }
}