/*
 * This file owns assembling **user-facing strings**: the 'what will be deleted along with it' list
 * before deleting a test paper, and the 'already saved' body for a document.
 *
 * Both share 'read data and compute a string': no DOM, no React, so they can be tested standalone
 * and called by both the dialog and the save flow.
 */

import type { Exam } from '../../../learn/exam'
import { examMetaLine } from '../../../learn/exam'
import type { LearnStore, TabRef } from '../../../learn/types'
import { docOf } from '../../../learn/types'
import { getNodeOfKind } from '../../../learn/v4/selectors'
import { nodeById } from '../../../learn/v4/view'
import { t } from '../../../i18n'

/**
 * Before deleting a **taken** test paper, list everything that goes with it one by one (body of
 * the first confirmation).
 *
 * Why spell it out: a past attempt is not one number — it is the answers, input order, per-question
 * time, screen-switch details, grading and the tutor's written error explanations; when the user
 * clicks 'delete' they should know what that means. What is counted follows the data, not hard-coded
 * ('3 error explanations' is computed, not a stock phrase).
 */
export function examDeleteWarn(exam: Exam): string {
  const attempts = exam.attempts.length
  const graded = exam.attempts.filter((a) => a.status === 'graded').length
  const explained = exam.attempts.filter((a) => a.explanation).length
  const abandoned = exam.attempts.filter((a) => a.status === 'abandoned').length
  return [
    t('"{0}" has been taken {1} times; deleting it also removes:', exam.title, attempts),
    t('· the answers, input order, per-question timing and blur records of these {0} attempts', attempts),
    graded ? t('· {0} graded results and {1} tutor-written mistake explanations', graded, explained) : '',
    abandoned ? t('· the records of {0} abandoned attempts', abandoned) : '',
    t('· the exam paper itself ({0} questions, {1})', exam.questions.length, examMetaLine(exam)),
    '',
    t('None of this can be recovered. After you click "I understand" you will be asked once more.'),
  ]
    .filter((line) => line !== '')
    .join('\n')
}

/**
 * The 'already saved' body of a document (node docs / notes), used to judge whether the draft in
 * the store actually changed.
 *
 * Local files are not in the store (content does not enter the data directory): return an empty
 * string — the comparison baseline for that path is the content just read back from disk, held by
 * LocalDoc itself (see its edit). A new-file tab also returns an empty string: it has no landing
 * spot yet, nothing on disk, so the baseline is an **empty document** (changing back to empty means
 * it is back to unwritten, and that draft disappears on its own).
 */
export function savedTextOf(store: LearnStore, ref: TabRef): string {
  // Web tabs have no draft body (no editor); same path as local files; workspace internal files and local files share the same path.
  // (baseline held by LocalDoc itself); guard context, focus report and system pages (settings / usage / memory / tutor settings / new goal)
  // likewise have no draft; a new-file tab's baseline is an empty document (see above).
  if (
    ref.kind === 'local' ||
    ref.kind === 'web' ||
    ref.kind === 'video' ||
    ref.kind === 'sponsors' ||
    ref.kind === 'vim' ||
    ref.kind === 'settings' ||
    ref.kind === 'pluginPage' ||
    ref.kind === 'user' ||
    ref.kind === 'terminal' ||
    ref.kind === 'classroom' ||
    ref.kind === 'usage' ||
    ref.kind === 'schedule' ||
    ref.kind === 'mind' ||
    ref.kind === 'prompt' ||
    ref.kind === 'agentTeam' ||
    ref.kind === 'knowledge' ||
    ref.kind === 'blank' ||
    ref.kind === 'draft'
  )
    return ''
  if (ref.kind === 'note') return ''
  if (ref.kind === 'super') {
    const superdoc = getNodeOfKind(store, ref.nodeId, 'superdoc')
    return superdoc?.kind === 'superdoc' ? superdoc.data.html : ''
  }
  const node = nodeById(store, ref.nodeId)
  if (!node) return ''
  return docOf(node, 'teaching')
}
