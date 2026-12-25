/**
 * Card face for exam cards and superdoc cards: attempt records (one row per attempt) / start
 * exam / "generate" when there is no content yet.
 *
 * Buttons must be **real buttons**: the canvas container captures the pointer on pointerdown,
 * and clicks on non-whitelisted elements are swallowed.
 */

import { t } from '../../../../i18n'
import type { LearnStore } from '../../../../learn/types'
import { findUpstreamDoc } from '../../../../learn/v4/selectors'
import { examRecordOf } from '../../../../learn/v4/examOps'
import type { ExamActions, NodeDocActions } from '../../explorer/types'
import { type CardView } from '../structureView'

export interface ExamBodyProps {
  card: CardView
  store: LearnStore
  docs: NodeDocActions
  exams: ExamActions
  /** Host document uuid of the exam / superdoc (used by the "generate" button on blank cards); null = not attached to a document yet */
  leafOwnerNodeId: string | null
  onToast?: (msg: string) => void
  /** File shell: dispatch the task to the group chat so the corresponding agent generates the content, instead of creating another local file */
  onGenerateFileContent?: (nodeUuid: string) => void
  /** Re-parse the node from the .exam.xml before starting the exam; returns the synced store, or null on failure */
  onSyncExamFile?: (nodeUuid: string) => Promise<LearnStore | null>
}

export function ExamBody({
  card,
  store,
  docs,
  exams,
  leafOwnerNodeId,
  onToast,
  onGenerateFileContent,
  onSyncExamFile,
}: ExamBodyProps) {
  const fileExam =
    card.kind === 'file' &&
    (card.file?.viewer === 'exam' || /\.exam\.xml$/i.test(card.file?.url ?? ''))
  const examLike = card.kind === 'exam' || fileExam
  const fileContentEmpty = fileExam && card.file?.empty === true
  const startExam = async () => {
    let current = store
    if (fileExam && onSyncExamFile) {
      const synced = await onSyncExamFile(card.uuid)
      if (!synced) return
      current = synced
    }
    const exam = examRecordOf(current, card.uuid)
    const host = exam ? findUpstreamDoc(current, exam.id) : undefined
    if (exam && !host) {
      onToast?.(t('This exam is not attached to a document yet: connect it to a document card to start'))
      return
    }
    if (exam && host) exams.onStart(host.id, exam.id)
  }

  /* An exam file with only a skeleton and no questions: first have the agent read the spec
     library and write the questions into the same .exam.xml. This assumes the file type is
     registered in the file content spec library (the spec comes from the card model) — for an
     unregistered type the agent cannot start, so this button should not appear. */
  if (fileContentEmpty && card.file?.spec) {
    return (
      <div className="flex items-center justify-between gap-2 px-3 pb-2">
        <span title={card.subtitle} className="min-w-0 flex-1 truncate text-[11px] text-ink-soft">
          {card.subtitle}
        </span>
        {onGenerateFileContent && (
          <button
            type="button"
            className="topo-btn shrink-0"
            title={t('Have the agent look up exam format and write questions into this XML')}
            onClick={() => onGenerateFileContent(card.uuid)}
          >
            {t('Generate content')}
          </button>
        )}
      </div>
    )
  }

  if (examLike && !card.blank) {
    /* Exam with content (no attempt records yet): show the exam button */
    return (
      <div className="flex items-center justify-between gap-2 px-3 pb-2">
        <span title={card.subtitle} className="min-w-0 flex-1 truncate text-[11px] text-ink-soft">
          {card.subtitle}
        </span>
        <button
          type="button"
          title={t('Start exam (opens separate exam window)')}
          onClick={startExam}
          className="topo-btn shrink-0"
        >
          {t('Start the exam')}
        </button>
      </div>
    )
  }

  if (card.blank && leafOwnerNodeId) {
    /*
      Exam / superdoc with no content generated yet: give a "generate" button — the exam flow
      first asks for type and difficulty, the superdoc flow first asks what experiment to make.
      **Already-generated ones are no longer shown** (the subtitle already carries the content).
    */
    return (
      <div className="flex items-center justify-between gap-2 px-3 pb-2">
        <span title={card.subtitle} className="min-w-0 flex-1 truncate text-[11px] text-ink-soft">
          {card.subtitle}
        </span>
        <button
          type="button"
          className="topo-btn shrink-0"
          onClick={() =>
            examLike
              ? docs.onNewExam(leafOwnerNodeId)
              : docs.onNewSuperDoc(leafOwnerNodeId, card.title)
          }
        >
          {examLike ? t('Generate exam paper') : t('Generate super document')}
        </button>
      </div>
    )
  }

  return (
    <div title={card.subtitle} className="truncate px-3 pb-2 text-[11px] text-ink-soft">
      {card.subtitle}
    </div>
  )
}
