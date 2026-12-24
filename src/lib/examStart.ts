/**
 * Start-an-exam channel.
 *
 * The exam window is owned by the learn workspace through useExamBridge: only it knows the live
 * attempt, the paper lookup and the "one exam at a time" rule. Chat surfaces (an in-bubble delivery
 * preview of an exam paper, for instance) sit several layers below it and have no prop path to that
 * bridge; threading one callback through message list → bubble → delivery block → preview would add
 * a parameter to five components for a single button.
 *
 * So the bridge registers one function on mount and any surface calls startExam(), the same idiom as
 * lib/docChip's target registry. Unregistered (chat shown outside a workspace) is a normal state, not
 * an error: the caller decides whether to hide the button or explain.
 */

/** What happened when a surface asked to start an exam */
export type ExamStartResult =
  /** The exam window is opening (or already open for this very exam) */
  | 'started'
  /** Another exam attempt is still in progress; the caller should say so */
  | 'busy'
  /** No bridge registered, or the paper no longer exists */
  | 'unavailable'

type Starter = (examId: string) => ExamStartResult

let starter: Starter | null = null

export function registerExamStarter(fn: Starter | null): void {
  starter = fn
}

export function startExam(examId: string): ExamStartResult {
  if (!examId) return 'unavailable'
  return starter ? starter(examId) : 'unavailable'
}