/**
 * Open-book paper preview (`.open.exam.xml`).
 *
 * Same read-only surface as a closed exam, but the preview speaks the open-book rules: the
 * learner will pick blanks in the exam window and click highlighted source text in the material
 * previews. Kept as its own component so the tab layer can choose it by file type without
 * branching inside every caller.
 */
import type { Exam } from '../../learn/exam'
import { ExamPaperPreview } from './ExamPaperPreview'

export interface OpenExamPaperPreviewProps {
  exam: Exam | null
  onStart?: () => void | Promise<void>
  showStart?: boolean
}

export function OpenExamPaperPreview(props: OpenExamPaperPreviewProps) {
  return <ExamPaperPreview {...props} openBook />
}