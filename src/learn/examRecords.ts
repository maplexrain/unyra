/**
 * Recording logic for the exam process: input stream, per-question time, screen switches, timeout
 * settlement.
 *
 * **Per-question time is derived by answer order**: each question's time = the timestamp of this
 * answer settling minus the timestamp of the last answer settling (the first counts from exam
 * start); time spent switched out in between is deducted. The old approach relied on scrolling a
 * 'timer area' on screen, which needed user cooperation and only ran the clock when the question
 * was scrolled into that area. Deriving by answer order needs no UI cooperation at all, and
 * matches the real question 'how long he spent on which question' more closely.
 *
 * All pure functions (no store access, no clock reads — time comes in as parameters), because this
 * layer is **evidence for the AI**: 'which question he answered first, which ones changed, how
 * long on each, how many times he switched out, which answers were given after timeout'. These
 * conclusions are all wrong on milliseconds and order; the eye cannot audit them, so only unit
 * tests can pin each one down (tests/examRecords.test.ts).
 *
 * Two design constraints:
 * 1. **One record channel only.** The answer itself is both 'the answer' and 'input order' — one
 *    write maintains answers and inputs together, so the two cannot drift apart (a separate
 *    'answer change record' was once considered; it says the same thing as the input stream, and
 *    the two copies would eventually disagree).
 * 2. **Merge happens on write.** Consecutive inputs on the same question within 5 seconds merge
 *    into one (still typing = one input); past 5 seconds counts as a 'change', appended as a new
 *    entry. The stream stays short while keeping 'which question changed'.
 */
import type { Exam, ExamAnswer, ExamAttempt, ExamInput } from './exam'
import { attemptOvertimeMs } from './exam'

/** Consecutive inputs on the same question within this window merge into one; past it counts as a 'change', appended as a new entry */
export const INPUT_MERGE_MS = 5000

/** Exam start: create the empty record for one exam attempt */
export function newAttempt(id: string, startedAt: number, forceSubmit: boolean): ExamAttempt {
  return {
    id,
    startedAt,
    status: 'ongoing',
    answers: [],
    inputs: [],
    dwell: {},
    blurs: [],
    forceSubmit,
  }
}

/** One answer sent up by the UI (sent each time it settles in the exam window) */
export interface InputEvent {
  questionId: string
  /** Option content list (single/multiple choice; legacy attempts may still hold option ids, normalized when grading); fill-in / short answer may also carry one along */
  value: string[]
  /** Fill-in / short answer text */
  text?: string
  /** Handwritten answer image uploaded by phone photo or cropped by the Agent (absolute path or dataURL) */
  image?: string
  /** Path of the original full-page photo image */
  rawImage?: string
  /** Moment it occurred (ms); injected by the caller, keeping this a pure function */
  at: number
}

/** Current answer for one question in an exam attempt */
export function answerOf(attempt: ExamAttempt, questionId: string): ExamAnswer | undefined {
  return attempt.answers.find((a) => a.questionId === questionId)
}

function overtimeAt(exam: Exam, attempt: ExamAttempt, at: number): boolean {
  if (exam.minutes <= 0) return false
  return at > attempt.startedAt + exam.minutes * 60_000
}

/**
 * Record one input.
 *
 * The merge criterion has two halves, both required: **same question**, and that entry is exactly
 * the **last** one in the stream, last updated within INPUT_MERGE_MS. 'Answering another
 * question in between then coming back to change' does not count as consecutive input, so it is
 * two entries — that is exactly the 'change' we want to see.
 *
 * The timeout mark is set on write: every entry settled after the time limit carries overtime,
 * so 'which answers were given after timeout' need not be inferred later on submission.
 */
export function recordInput(attempt: ExamAttempt, exam: Exam, ev: InputEvent): ExamAttempt {
  const value = Array.isArray(ev.value) ? ev.value.filter((x): x is string => typeof x === 'string') : []
  const text = typeof ev.text === 'string' ? ev.text : undefined
  const image = typeof ev.image === 'string' ? ev.image : undefined
  const rawImage = typeof ev.rawImage === 'string' ? ev.rawImage : undefined
  const overtime = overtimeAt(exam, attempt, ev.at)

  const inputs = attempt.inputs.slice()
  const tail = inputs[inputs.length - 1]
  const merge = !!tail && tail.questionId === ev.questionId && ev.at - (tail.updatedAt ?? tail.at) <= INPUT_MERGE_MS

  /*
   * Per-question time: how long since the **last settle** (the first counts from exam start).
   * A merged entry (continuing to type on the same question within 5 seconds) does not count —
   * that is not 'switching to another question', and there is no need to fragment the time.
   */
  const previousAt = tail ? (tail.updatedAt ?? tail.at) : attempt.startedAt
  const dwell =
    merge || ev.at <= previousAt ? attempt.dwell : addDwell(attempt, ev.questionId, activeMsBetween(attempt, previousAt, ev.at))

  if (merge) {
    inputs[inputs.length - 1] = {
      ...tail,
      value,
      ...(text === undefined ? {} : { text }),
      updatedAt: ev.at,
      ...(overtime ? { overtime: true } : {}),
    }
  } else {
    inputs.push({ questionId: ev.questionId, value, ...(text === undefined ? {} : { text }), ...(image === undefined ? {} : { image }), ...(rawImage === undefined ? {} : { rawImage }), at: ev.at, ...(overtime ? { overtime: true } : {}) })
  }

  // answers and inputs share a source: question order follows the first input order, and both grading and display read it that way
  const answers = attempt.answers.slice()
  const idx = answers.findIndex((a) => a.questionId === ev.questionId)
  const next: ExamAnswer = { questionId: ev.questionId, value, ...(text === undefined ? {} : { text }), ...(image === undefined ? {} : { image }), ...(rawImage === undefined ? {} : { rawImage }) }
  const rawToAdd = rawImage || image
  let handwrittenImages = attempt.handwrittenImages
  if (rawToAdd) {
    const list = handwrittenImages ? handwrittenImages.slice() : []
    if (!list.includes(rawToAdd)) list.push(rawToAdd)
    handwrittenImages = list
  }
  if (idx < 0) answers.push(next)
  else answers[idx] = next

  return { ...attempt, inputs, answers, dwell, ...(handwrittenImages ? { handwrittenImages } : {}) }
}

/**
 * Milliseconds 'the person was actually in the exam window' during a span: total duration minus
 * the switched-out portion.
 *
 * Screen-switch duration is recorded too (see blurs), but counting it into per-question time
 * would turn 'switched out to look up material for five minutes' into 'thought on this question
 * for five minutes' — two very different conclusions. An unclosed switch counts as lasting until
 * to.
 */
export function activeMsBetween(attempt: ExamAttempt, from: number, to: number): number {
  if (!(to > from)) return 0
  let away = 0
  for (const b of attempt.blurs) {
    const end = b.ms > 0 ? b.start + b.ms : to
    const overlap = Math.min(to, end) - Math.max(from, b.start)
    if (overlap > 0) away += overlap
  }
  return Math.max(0, to - from - Math.min(away, to - from))
}

/** Attribute a span of time to a question head (the time derived by answer order) */
function addDwell(attempt: ExamAttempt, questionId: string, ms: number): Record<string, number> {
  if (!questionId || !Number.isFinite(ms) || ms <= 0) return attempt.dwell
  return { ...attempt.dwell, [questionId]: Math.round((attempt.dwell[questionId] ?? 0) + ms) }
}

/** Leave the exam window (switch out): open a record; recordBlurEnd fills in the duration on return */
export function recordBlurStart(attempt: ExamAttempt, at: number): ExamAttempt {
  const blurs = attempt.blurs.slice()
  const tail = blurs[blurs.length - 1]
  // One already unclosed (repeated blur trigger): do not open a new one, otherwise the duration would be counted twice
  if (tail && tail.ms === 0) return attempt
  blurs.push({ start: at, ms: 0 })
  return { ...attempt, blurs }
}

/** Back in the exam window: close the last switch-out record */
export function recordBlurEnd(attempt: ExamAttempt, at: number): ExamAttempt {
  const blurs = attempt.blurs.slice()
  const tail = blurs[blurs.length - 1]
  if (!tail || tail.ms !== 0) return attempt
  blurs[blurs.length - 1] = { start: tail.start, ms: Math.max(0, at - tail.start) }
  return { ...attempt, blurs }
}

/** Total switch-out duration so far (including the unclosed one), shown in the list */
export function blurMsOf(attempt: ExamAttempt, now: number): number {
  return attempt.blurs.reduce((s, b) => s + (b.ms > 0 ? b.ms : Math.max(0, now - b.start)), 0)
}

/** Switch-outs not yet closed (filled in by end moment on submit / abandon) */
export function hasOpenBlur(attempt: ExamAttempt): boolean {
  const tail = attempt.blurs[attempt.blurs.length - 1]
  return !!tail && tail.ms === 0
}

/**
 * End an exam attempt: submitted or abandoned.
 *
 * Only the 'time' layer is settled: end moment, unclosed switch-outs, how long past timeout.
 * Grading is not done here (objective grading in the store, subjective questions to the Agent) —
 * **abandoned exams are never graded**, which the user explicitly required: score 0, no
 * explanation.
 */
export function settleAttempt(
  attempt: ExamAttempt,
  exam: Exam,
  outcome: { status: 'submitted' | 'abandoned'; at: number },
): ExamAttempt {
  const closed = hasOpenBlur(attempt) ? recordBlurEnd(attempt, outcome.at) : attempt
  return {
    ...closed,
    status: outcome.status,
    endedAt: outcome.at,
    overtimeMs: attemptOvertimeMs(exam, closed, outcome.at),
  }
}

/** Last moment one question was updated in the input stream; null if never answered */
export function lastInputAt(attempt: ExamAttempt, questionId: string): number | null {
  for (let i = attempt.inputs.length - 1; i >= 0; i--) {
    if (attempt.inputs[i].questionId === questionId) return attempt.inputs[i].updatedAt ?? attempt.inputs[i].at
  }
  return null
}

/** Input entry count for one question (>1 means changed) — the 'hesitation' signal in lists and explanations */
export function inputCountOf(attempt: ExamAttempt, questionId: string): number {
  return attempt.inputs.filter((x) => x.questionId === questionId).length
}

/** Input stream summary: per-line 'which entry, which question, when' for the UI and model */
export function inputTimeline(attempt: ExamAttempt, labelOf: (questionId: string) => string): string[] {
  return attempt.inputs.map((x: ExamInput, i) => {
    const when = new Date(x.updatedAt ?? x.at)
    const clock = String(when.getHours()).padStart(2, '0') + ':' + String(when.getMinutes()).padStart(2, '0') + ':' + String(when.getSeconds()).padStart(2, '0')
    return (
      'Entry ' + (i + 1) + ' · ' + labelOf(x.questionId) + ' · ' + clock +
      (x.updatedAt ? ' (continuous input, starting ' + new Date(x.at).toTimeString().slice(0, 8) + ')' : '') +
      (x.overtime ? ' · overtime' : '')
    )
  })
}
