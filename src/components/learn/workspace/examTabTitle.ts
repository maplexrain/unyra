/**
 * Title of an exam paper tab: the paper's own title. An old attemptId on a persisted tab is
 * ignored here because every exam tab now renders the read-only paper preview.
 */
import type { LearnStore } from '../../../learn/types'
import { examRecordOf, toExam } from '../../../learn/v4/examOps'
import { t } from '../../../i18n'

export function examTabTitleFor(store: LearnStore, examId: string, _attemptId?: string): string | undefined {
  const rec = examRecordOf(store, examId)
  if (!rec) return undefined
  if (rec.title.trim()) return rec.title
  return t(toExam(store, rec).kind === 'openbook' ? 'Untitled open-book exam' : 'Untitled exam')
}