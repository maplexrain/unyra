import ConfirmDialog from '../../ConfirmDialog'
import { examDeleteWarn } from './labels'
import { examAttempted, type Exam } from '../../../learn/exam'
import type { PendingNodeDelete } from './useCanvasChannel'
import { t } from '../../../i18n'

/** State and actions needed by the four delete confirm dialogs (state and submit actions live in useDeleteFlows) */
export interface DeleteConfirmsProps {
  pendingDelete: PendingNodeDelete | null
  commitRemoveNode: () => void
  onCancelRemoveNode: () => void
  pendingExamDelete: Exam | null
  examDeleteStage: 'warn' | 'final'
  commitRemoveExam: () => void
  onCancelExam: () => void
  pendingNoteDelete: { nodeId: string; name: string } | null
  commitRemoveNote: (nodeId: string, name: string) => void
  onCancelNote: () => void
  pendingSuperDelete: { nodeId: string; name: string } | null
  commitRemoveSuperDoc: (nodeId: string, name: string) => void
  onCancelSuper: () => void
}

/** Centralized rendering of delete confirm dialogs: delete target/node, delete exam (two levels), delete note, delete super doc */
export function DeleteConfirms({
  pendingDelete,
  commitRemoveNode,
  onCancelRemoveNode,
  pendingExamDelete,
  examDeleteStage,
  commitRemoveExam,
  onCancelExam,
  pendingNoteDelete,
  commitRemoveNote,
  onCancelNote,
  pendingSuperDelete,
  commitRemoveSuperDoc,
  onCancelSuper,
}: DeleteConfirmsProps) {
  return (
    <>
      {pendingExamDelete && (
        <ConfirmDialog
          title={examDeleteStage === 'warn' ? t('This exam paper has been taken — deleting it takes the following with it') : t('Final confirmation: delete this exam paper?')}
          message={
            examDeleteStage === 'warn'
              ? examDeleteWarn(pendingExamDelete)
              : examAttempted(pendingExamDelete)
                ? t('"{0}" and its {1} exam records will be permanently removed; if this was a mistake, press Ctrl+Z to undo.', pendingExamDelete.title, pendingExamDelete.attempts.length)
                : t('"{0}" has never been taken; deleting it just discards the questions, and you can ask the Super Tutor to write a new one anytime.', pendingExamDelete.title)
          }
          confirmLabel={examDeleteStage === 'warn' ? t('I understand, continue') : t('Delete exam paper')}
          z="z-[90]"
          onConfirm={commitRemoveExam}
          onCancel={onCancelExam}
        />
      )}

      {pendingNoteDelete && (
        <ConfirmDialog
          title={t('Delete this note?')}
          message={t(
            '"{0}" is a standalone file ({node}.notes/{1}.md); deleting it removes the file itself as well. If this was a mistake, press Ctrl+Z to undo.',
            pendingNoteDelete.name,
            pendingNoteDelete.name,
          )}
          confirmLabel={t('Delete note')}
          z="z-[90]"
          onConfirm={() => {
            const p = pendingNoteDelete
            onCancelNote()
            commitRemoveNote(p.nodeId, p.name)
          }}
          onCancel={onCancelNote}
        />
      )}

      {pendingSuperDelete && (
        <ConfirmDialog
          title={t('Delete this Super Doc?')}
          message={t(
            '"{0}" is an interactive HTML document and cannot be recovered once deleted (Ctrl+Z undoes this). The persistence functions (methods) used with it are kept, and you can ask the Super Tutor in the conversation to regenerate them when needed.',
            pendingSuperDelete.name,
          )}
          confirmLabel={t('Delete Super Doc')}
          z="z-[90]"
          onConfirm={() => {
            const p = pendingSuperDelete
            onCancelSuper()
            commitRemoveSuperDoc(p.nodeId, p.name)
          }}
          onCancel={onCancelSuper}
        />
      )}

      {pendingDelete && (
        <ConfirmDialog
          title={pendingDelete.kind === 'goal' ? t('Delete the entire learning goal?') : t('Delete this document node?')}
          message={
            pendingDelete.kind === 'goal'
              ? t('"{0}" is a learning goal; deleting it also removes its {1} document nodes, conversations, and exams. Press Ctrl+Z to undo.', pendingDelete.title, Math.max(0, pendingDelete.count))
              : t('Delete only "{0}": its links are removed and its children stay on the canvas as roots; bound notes and super docs are unbound and stay. Press Ctrl+Z to undo.', pendingDelete.title)
          }
          confirmLabel={pendingDelete.kind === 'goal' ? t('Delete goal') : t('Delete')}
          z="z-[90]"
          onConfirm={commitRemoveNode}
          onCancel={onCancelRemoveNode}
        />
      )}
    </>
  )
}
