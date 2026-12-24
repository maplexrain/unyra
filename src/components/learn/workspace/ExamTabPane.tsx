/**
 * Exam paper tab body: a read-only preview of the paper plus the top-bar "开考" entry.
 *
 * Starting from the tab reuses the same path as the canvas card's start button: for `.exam.xml`
 * file nodes the XML is re-parsed into the node cache first, then the host document and exam are
 * resolved from the latest store before handing over to the exam bridge (which owns single-window
 * focus / conflict rules).
 */
import { useCallback } from 'react'
import type { LearnStore } from '../../../learn/types'
import type { NodeRecord } from '../../../learn/v4/types'
import { findUpstreamDoc, getNodeOfKind, getParent } from '../../../learn/v4/selectors'
import { examRecordOf, toExam } from '../../../learn/v4/examOps'
import { syncExamFileNode } from '../../../learn/v4/examFileSync'
import { withFileSyncLock } from '../../../learn/v4/fileSyncMutex'
import { rebaseSyncedNode } from '../../../learn/ops/assemble'
import { t } from '../../../i18n'
import { ExamPaperPreview } from '../../exam/ExamPaperPreview'
import { OpenExamPaperPreview } from '../../exam/OpenExamPaperPreview'

export interface ExamTabPaneProps {
  store: LearnStore
  nodeId: string
  getLatest: () => LearnStore
  set: (store: LearnStore) => void
  onToast: (message: string) => void
  /** Open the standalone exam window for the resolved host document + exam id */
  onStartExam: (hostNodeId: string, examId: string) => void
}

export function ExamTabPane({ store, nodeId, getLatest, set, onToast, onStartExam }: ExamTabPaneProps) {
  const rec = examRecordOf(store, nodeId)
  const exam = rec ? toExam(store, rec) : null

  const start = useCallback(async () => {
    const before = getLatest()
    const file = getNodeOfKind(before, nodeId, 'file') as NodeRecord<'file'> | undefined
    if (file && (file.data.viewer === 'exam' || /\.exam\.xml$/i.test(file.data.url ?? ''))) {
      const synced = await withFileSyncLock(nodeId, () => syncExamFileNode(getLatest(), nodeId))
      if (!synced.ok) {
        onToast(t('试卷解析失败：{0}', synced.error))
        return
      }
      if (synced.changed) {
        const rebased = rebaseSyncedNode(getLatest(), synced.store, nodeId)
        if (rebased) set(rebased)
      }
    }
    const current = getLatest()
    const currentRec = examRecordOf(current, nodeId)
    if (!currentRec) {
      onToast(t('这场试卷已经不在了'))
      return
    }
    if (currentRec.data.questions.length === 0) {
      onToast(t('这份试卷还没有题目'))
      return
    }
    const host = findUpstreamDoc(current, nodeId) ?? getParent(current, nodeId)
    if (!host) {
      onToast(t('这份试卷还没绑到文档上：拖线连到某张文档卡之后就能开考'))
      return
    }
    onStartExam(host.id, nodeId)
  }, [getLatest, nodeId, onStartExam, onToast, set])

  if (!exam) return <ExamPaperPreview exam={exam} onStart={start} />
  return exam.kind === 'openbook' ? (
    <OpenExamPaperPreview exam={exam} onStart={start} />
  ) : (
    <ExamPaperPreview exam={exam} onStart={start} />
  )
}