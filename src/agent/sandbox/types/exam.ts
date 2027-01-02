/**
 * This file owns the exam group of the sandbox type contract: question payloads,
 * exam tool dependencies, stage actions, and the EXAM_ACTIONS stage table (the
 * only runtime value in this directory).
 *
 * It was split out of src/agent/sandbox/types.ts by API capability group. Shapes
 * are unchanged and everything is re-exported verbatim through the
 * src/agent/sandbox/types.ts facade, so callers keep their import paths.
 */

/** Exam request: every field stays unknown; validation is delegated to learn/exam's normalize* */
export interface CreateExamPayload {
  title?: unknown
  kind?: unknown
  level?: unknown
  /**
   * Time limit (minutes). Quizzes omit it (untimed); every other kind must give
   * one, no lower than question count × 2 — the floor is enforced by
   * learn/exam's resolveExamMinutes, not a gentlemen's agreement in the prompt.
   */
  minutes?: unknown
  questions: unknown
}

/** Exam tool dependencies: injected by the learning workspace; the sandbox itself never touches the store structure */
export interface ExamToolDeps {
  stage: () => 'idle' | 'grading'
  createExam: (payload: CreateExamPayload) => { ok: boolean; message: string }
  /** Read an exam; with attemptId it reads that specific attempt (grading and explanations need one attempt's history); offset/limit pagination */
  readExam: (query?: string | { attemptId?: string; offset?: number; limit?: number }) => string
  /** Read the goal's flat question bank (existing questions to reference while authoring) */
  readQuestionBank?: (query?: Record<string, unknown>) => string
  gradeExam: (payload: unknown) => { ok: boolean; message: string; result?: Record<string, unknown> }
  /** Rotate the whole handwritten answer sheet clockwise */
  rotateSheet?: (payload: unknown) => Promise<unknown>
  /** Pre-check the crop red box around handwritten answers */
  previewCrop?: (payload: unknown) => Promise<unknown>
  /** Crop the handwritten answer image and paste it onto the matching question */
  cropAnswer?: (payload: unknown) => Promise<{ ok: boolean; message: string; croppedPath?: string }>
  /** Write the explanation for wrong answers: the second step after grading, recorded on the same attempt (the record is an independent HTML file node under the paper) */
  explainExam: (payload: unknown) => { ok: boolean; message: string }
  /** Delete an exam paper; only accepts one that has never been graded — graded papers must be deleted by the user in the UI, see examDeleteBlock in learn/exam */
  deleteExam: (examId?: string) => { ok: boolean; message: string }
}

export type ExamAction = 'create' | 'grade' | 'cropAnswer' | 'previewCrop' | 'rotateSheet' | 'explain' | 'delete'

/**
 * Stages constrain only writes (create / grade / void): with papers awaiting
 * grading, no new paper can be created, and vice versa, so the model neither
 * produces a fresh paper mid-answer nor grades twice.
 *
 * Reads (exam.read) are not in this table and stay open at any time. It used to
 * be available only while papers awaited grading, so right after generating a
 * paper, checking the questions or looking for existing papers returned only
 * a "no paper awaiting grading" message — and that "no" counted as a failed
 * call. In a real run the model thus burned two extra turns just to confirm
 * whether the paper was created (see failureHeader and the read comment in
 * learn/useAgent).
 */
export const EXAM_ACTIONS: Record<'idle' | 'grading', ExamAction[]> = {
  idle: ['create', 'delete'],
  // Grading and explanation are two steps of one workflow: both must be allowed in the same stage; the second step stays in grading after the first call
  // Grading, sheet rotation, crop pre-check, crop-and-paste, and explanation are stages of the same workflow, all allowed in the same stage
  grading: ['grade', 'rotateSheet', 'previewCrop', 'cropAnswer', 'explain'],
}

