/**
 * When an exam file node is auto-renamed from its placeholder name to the title written in
 * the XML, its existing attempt-record nodes must follow: their card title, real HTML file
 * name, embedded document title and HTML heading all still carry the placeholder exam title
 * otherwise (e.g. 「未命名试卷 · 第1次作答」 / 「未命名试卷-第1次作答.html」).
 */
import type { LearnStore } from '../types'
import type { FileData } from './model'
import type { NodeRecord } from './types'
import {
  attemptFileName,
  attemptNodeTitle,
  attemptNodesOf,
  writeAttemptHtml,
} from './attemptNodes'
import { renameFileNodeInStore } from './fileRename'
import { updateNode } from './ops'
import { applyGraph, graphOf } from './storeGraph'

export interface RenameAttemptsResult {
  store: LearnStore
  warnings: string[]
}

export async function renameAttemptNodesForExam(
  store: LearnStore,
  examId: string,
  examTitle: string,
): Promise<RenameAttemptsResult> {
  const ordered = attemptNodesOf(store, examId)
  let next = store
  const warnings: string[] = []

  for (let index = 0; index < ordered.length; index++) {
    const id = ordered[index].id
    const ordinal = index + 1
    const current = next.nodes[id]
    if (!current || current.kind !== 'file') continue
    const data = current.data as FileData
    if (data.attemptOf !== examId) continue

    const displayTitle = attemptNodeTitle(examTitle, ordinal)
    const fileName = attemptFileName(examTitle, ordinal)
    const renamed = await renameFileNodeInStore(next, id, displayTitle, { fileName, displayTitle })
    if (!renamed.ok) {
      warnings.push(`Attempt record "${current.title}" kept its old name: ${renamed.error}`)
      continue
    }
    next = renamed.store
    if (renamed.warnings?.length) warnings.push(...renamed.warnings)

    const live = next.nodes[id] as NodeRecord<'file'> | undefined
    if (!live) continue
    const liveData = live.data as FileData
    const doc = liveData.attemptDoc
    if (!doc) continue

    const nextDoc = { ...doc, title: examTitle }
    const patched = updateNode(graphOf(next), id, {
      data: { ...liveData, attemptDoc: nextDoc },
    })
    if (!patched.ok) {
      warnings.push(`Attempt record "${displayTitle}" kept its old embedded title: ${patched.error}`)
      continue
    }
    next = applyGraph(next, patched.state)

    const updatedNode = next.nodes[id] as NodeRecord<'file'> | undefined
    if (updatedNode) {
      const wrote = await writeAttemptHtml(next, updatedNode, nextDoc)
      if (!wrote) {
        warnings.push(`Attempt record "${displayTitle}" was renamed, but its HTML content could not be rewritten`)
      }
    }
  }

  return { store: next, warnings }
}
