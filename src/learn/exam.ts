/**
 * Public entry (barrel) for learn exams: implementation is split by responsibility under
 * learn/exam/; this file only re-exports the original exports verbatim, so callers'
 * imports need no change.
 *
 * Domain notes (two layers: one Exam is a paper, one ExamAttempt is a sitting; grading
 * has a local and an Agent layer) sit at the top of exam/types.ts, moved there verbatim.
 *
 * - exam/types.ts  Data shapes: paper / one sitting / question / answer / grading result
 * - exam/parse.ts  Fault-tolerant parsing of exam input (model output -> questions)
 * - exam/grade.ts  Objective-question grading and paper totals
 * - exam/view.ts   Tags, time limit, stages, past-score summary, and the api.exam.read
 *   payload
 */

export type {
  ExamQuestionType,
  ExamOption,
  ExamQuestion,
  ExamAnswer,
  ExamResultItem,
  AttemptStatus,
  ExamInput,
  ExamBlur,
  ExamMatchError,
  ExamAttempt,
  Exam,
  ExamKind,
  ExamLevel,
} from './exam/types'

export type { QuestionsParse } from './exam/parse'
export { EXAM_SHAPE_HINT, OPEN_BOOK_BLANK, normalizeQuestions, parseQuestions, validateOpenBookQuestions } from './exam/parse'
export { sanitizeExamSvg } from './exam/svg'
export {
  cleanTagList,
  matchOptionContent,
  normalizeAnswerValues,
  normalizeContentText,
  normalizeExamAnswer,
  normalizeExamQuestion,
  normalizeExamQuestions,
  optionLetterOf,
  optionStoredValue,
  optionTokenToContent,
} from './exam/optionContent'

export {
  examTotalPoints,
  gradeObjective,
  gradeObjectiveAll,
  hasAnswerValue,
  isAutoGradable,
  objectiveSummary,
  unansweredCount,
} from './exam/grade'

export type { AttemptBrief, ExamPhase } from './exam/view'
export {
  EXAM_KIND_LABEL,
  EXAM_KIND_SIZE,
  EXAM_KINDS,
  EXAM_LEVEL_LABEL,
  EXAM_LEVELS,
  EXAM_MINUTES_PER_QUESTION,
  EXAM_PASS_RATIO,
  EXAM_PHASE_LABEL,
  QUESTION_TYPE_LABEL,
  attemptBrief,
  attemptDeadline,
  attemptDurationMs,
  attemptHistory,
  attemptOvertimeMs,
  attemptScore,
  examAttempted,
  examDeleteBlock,
  examMetaLine,
  examMinutesFloor,
  examPhase,
  examReadPayload,
  fallbackMinutes,
  formatDuration,
  normalizeKind,
  normalizeLevel,
  questionsMix,
  resolveExamMinutes,
  wrongQuestions,
} from './exam/view'

