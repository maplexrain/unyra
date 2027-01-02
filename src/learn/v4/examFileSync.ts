/**
 * XML → node-cache synchronizer for exam file nodes.
 *
 * `.exam.xml` is the source of truth for the paper; `data.exam` is only the sync cache used by
 * the canvas / exam window. When the agent writes the XML and only updates `viewerMeta.questions`
 * (or only touches the file), the cache lags: the card shows 18 questions but starting the exam
 * shows 0. Here the real XML is re-parsed back into the node so both sides stay in sync.
 */

import type { LearnStore } from '../types'
import type { NodeRecord } from './types'
import { resolveFileUrlRef } from '../pathAliases'
import { userAbsPath } from '../../lib/storage'
import { readLocalFile } from '../../lib/localFiles'
import { parseExamXml } from '../exam/xml'
import { normalizeExamQuestions } from '../exam/optionContent'
import { updateNodeInStore } from './storeOps'
import { renameFileNodeInStore } from './fileRename'
import { attemptNodesOf } from './attemptNodes'
import { renameAttemptNodesForExam } from './attemptRename'
import { isPlaceholderFileTitle } from './fileTitlePlaceholders'
import { mergeExamQuestionsIntoBank } from '../questionBank'

export interface ExamFileSyncOk {
  ok: true
  store: LearnStore
  changed: boolean
  questionCount: number
  /** Authoritative url after sync (if renamed, it is already the new path); handed to the agent in the receipt, no need to guess */
  url?: string
  renamed?: boolean
  warnings?: string[]
}

export type ExamFileSyncResult = ExamFileSyncOk | { ok: false; error: string }

function examFileNode(store: LearnStore, nodeId: string): NodeRecord<'file'> | null {
  const node = store.nodes[nodeId]
  if (!node || node.kind !== 'file') return null
  const data = (node as NodeRecord<'file'>).data
  if (data.fileKind === 'web' || /^https?:/i.test(data.url ?? '')) return null
  if (data.viewer === 'exam' || /\.exam\.xml$/i.test(data.url ?? '')) {
    return node as NodeRecord<'file'>
  }
  return null
}

/** Whether the parsed result is equivalent to the node's existing exam (attempts are not compared; attempts live only on the node). */
function samePaper(a: NodeRecord<'file'>['data']['exam'], b: NodeRecord<'file'>['data']['exam']): boolean {
  if (!a || !b) return false
  return (
    a.examKind === b.examKind &&
    a.level === b.level &&
    a.minutes === b.minutes &&
    JSON.stringify(a.questions) === JSON.stringify(b.questions)
  )
}

export async function syncExamFileNode(store: LearnStore, nodeId: string): Promise<ExamFileSyncResult> {
  const node = examFileNode(store, nodeId)
  if (!node) return { ok: false, error: 'This node is not an exam paper file' }
  const ref = resolveFileUrlRef(node.data.url, { goalId: node.goalId })
  if (!ref) return { ok: false, error: 'The exam paper path could not be resolved; please re-select the file' }
  const absPath = ref.kind === 'absolute' ? ref.path : userAbsPath(ref.path)
  if (!absPath) return { ok: false, error: 'The exam paper file could not be located on disk' }

  const read = await readLocalFile(absPath)
  if (!read.ok) return { ok: false, error: read.error || 'Failed to read the exam paper file' }
  const parsed = parseExamXml(read.content)
  if (!parsed.ok) return { ok: false, error: `Exam XML parse failed: ${parsed.error}` }

  // The answer record is a standalone HTML node under the paper node; paper data is no longer written back — here only the count feeds the summary
  const attempts = attemptNodesOf(store, node.id).length
  const paperTitle = parsed.paper.title?.trim() || node.title.trim()
  const fallbackTags = paperTitle ? [paperTitle] : []
  const questions = normalizeExamQuestions(parsed.paper.questions, { fallbackTags })
  const nextExam = { ...parsed.paper, questions, attempts: [] }
  const xmlTitle = parsed.paper.title?.trim()
  const shouldRename =
    Boolean(xmlTitle) &&
    isPlaceholderFileTitle(node.title) &&
    xmlTitle !== node.title.trim()
  const metaOutdated =
    node.data.viewerMeta?.questions !== parsed.paper.questions.length ||
    node.data.viewerMeta?.attempts !== attempts ||
    node.data.viewerMeta?.examKind !== parsed.paper.examKind ||
    node.data.viewerMeta?.level !== parsed.paper.level ||
    node.data.viewerMeta?.minutes !== parsed.paper.minutes ||
    node.data.contentEmpty !== (parsed.paper.questions.length === 0)
  // Every paper written to disk contributes its individual questions to the goal's flat bank;
  // already-known questions are skipped (and old entries get options / tags / content answers refreshed).
  // Do this before the "nothing changed" early return so an older paper backfills the bank on its next sync.
  const bank = mergeExamQuestionsIntoBank(store, node.goalId, questions, { tags: fallbackTags })
  const bankChanged = bank.store !== store
  const baseStore = bank.store
  if (samePaper(node.data.exam, nextExam) && !metaOutdated && !shouldRename && !bankChanged) {
    return { ok: true, store, changed: false, questionCount: parsed.paper.questions.length }
  }

  const meta = {
    ...(node.data.viewerMeta ?? {}),
    questions: parsed.paper.questions.length,
    attempts,
    examKind: parsed.paper.examKind,
    level: parsed.paper.level,
    minutes: parsed.paper.minutes,
  }
  const written = updateNodeInStore(baseStore, node.id, {
    data: {
      viewer: 'exam',
      exam: nextExam,
      viewerMeta: meta,
      contentEmpty: parsed.paper.questions.length === 0,
    },
  })
  if (!written.ok) return { ok: false, error: written.error }

  /*
   * After content generation the agent often writes only the title into the XML title attribute,
   * and the node still reads "Untitled exam". Here we do one real rename by title (and sync the
   * on-disk file), only on placeholder titles, without overriding a user-chosen name; a rename
   * failure does not affect paper sync.
   */
  let nextStore = written.store
  const warnings: string[] = []
  let renamedUrl: string | undefined
  let renamed = false
  if (shouldRename && xmlTitle) {
    const r = await renameFileNodeInStore(nextStore, node.id, xmlTitle)
    if (r.ok) {
      nextStore = r.store
      renamed = true
      renamedUrl = r.url
      if (r.warnings?.length) warnings.push(...r.warnings)
      // Attempt records created while the paper still had its placeholder name follow the
      // settled paper title (node title, real file name and embedded HTML heading).
      const attempts = await renameAttemptNodesForExam(nextStore, node.id, xmlTitle)
      nextStore = attempts.store
      if (attempts.warnings.length) warnings.push(...attempts.warnings)
    } else {
      // A failed rename must not count as "synced": the node still points at the old name, and next open reports a missing path
      warnings.push(`Paper was written, but renaming failed: ${r.error}`)
    }
  }
  const afterUrl = (nextStore.nodes[node.id] as NodeRecord<'file'> | undefined)?.data.url
  return {
    ok: true,
    store: nextStore,
    changed: true,
    questionCount: parsed.paper.questions.length,
    ...(renamedUrl ?? afterUrl ? { url: renamedUrl ?? afterUrl } : {}),
    renamed,
    ...(warnings.length ? { warnings } : {}),
  }
}
