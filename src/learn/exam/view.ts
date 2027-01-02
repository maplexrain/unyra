/** This file owns: the exam paper's display shape and the read-load — labels, time limit, phase, past score summaries, and the JSON returned to the model by api.exam.read. */

import type {
  AttemptStatus,
  Exam,
  ExamAttempt,
  ExamKind,
  ExamLevel,
  ExamQuestion,
  ExamQuestionType,
} from './types'
import { examTotalPoints, hasAnswerValue, isAutoGradable } from './grade'
import { normalizeAnswerValues } from './optionContent'
import { t } from '../../i18n'

/** Time-limit floor: at least 2 minutes per question (floor only; the Agent should go higher based on question count and difficulty) */
export const EXAM_MINUTES_PER_QUESTION = 2

export function examMinutesFloor(questionCount: number): number {
  return Math.max(0, Math.round(questionCount)) * EXAM_MINUTES_PER_QUESTION
}

/**
 * Validate the time limit the Agent gave. A quiz is always 0 (untimed); others must be ≥ the floor.
 * On failure that message is returned to the model verbatim — it cannot see its own arguments,
 * so only this sentence can help it correct.
 */
export function resolveExamMinutes(
  raw: unknown,
  kind: ExamKind,
  questionCount: number,
): { ok: true; minutes: number } | { ok: false; message: string } {
  if (kind === 'quiz') return { ok: true, minutes: 0 }
  // Open-book paper is untimed by default (0). A positive limit is allowed, but still respects
  // the same floor as a closed-book paper so a generated paper cannot accidentally get a
  // impossible limit.
  if (kind === 'openbook' && (raw === undefined || raw === null || raw === '' || Number(raw) === 0)) {
    return { ok: true, minutes: 0 }
  }
  const floor = examMinutesFloor(questionCount)
  const n = typeof raw === 'number' ? raw : Number(raw)
  if (!Number.isFinite(n) || n <= 0) {
    return {
      ok: false,
      message:
        'This exam needs a time limit: minutes must be an integer number of minutes. The minimum is question count × ' + EXAM_MINUTES_PER_QUESTION + ' = ' +
        floor + ' minutes (' + questionCount + ' questions) — that is only the floor; estimate carefully by question count and difficulty ' +
        '(allow extra time for questions requiring work or calculation). Quizzes (kind: "quiz") do not need minutes: they are untimed. ' +
        'Open-book papers (kind: "openbook") are also untimed by default; write 0 or omit minutes.',
    }
  }
  const minutes = Math.round(n)
  if (minutes < floor) {
    return {
      ok: false,
      message:
        'minutes ' + minutes + ' is too short: ' + questionCount + ' questions need at least ' + floor + ' minutes (' +
        EXAM_MINUTES_PER_QUESTION + ' minutes per question). Re-estimate, e.g. ' + Math.ceil(floor * 1.3) + ' minutes.',
    }
  }
  return { ok: true, minutes }
}

/** Fallback time limit for loading / migration: old papers have no minutes, backfill 1.5× the floor */
export function fallbackMinutes(kind: ExamKind, questionCount: number): number {
  if (kind === 'quiz' || kind === 'openbook') return 0
  return Math.max(EXAM_MINUTES_PER_QUESTION, Math.ceil(examMinutesFloor(questionCount) * 1.5))
}

export const EXAM_KINDS: ExamKind[] = ['quiz', 'test', 'exam', 'openbook']
export const EXAM_LEVELS: ExamLevel[] = ['easy', 'medium', 'hard', 'extreme']

export const EXAM_KIND_LABEL: Record<ExamKind, string> = {
  quiz: 'Quiz',
  test: 'Test',
  exam: 'Major exam',
  openbook: 'Open-book exam',
}

/** Question-count scale per kind (written into the prompt for the Agent to gauge) */
export const EXAM_KIND_SIZE: Record<ExamKind, string> = {
  quiz: 'Around 10 questions',
  test: '20–30 questions',
  exam: '40+ questions',
  openbook: '10–20 questions',
}

export const EXAM_LEVEL_LABEL: Record<ExamLevel, string> = {
  easy: 'Easy',
  medium: 'Medium level',
  hard: 'Hard',
  extreme: 'Extreme',
}

/** The paper's row in the list: kind · level · time limit (used by list, copy tab, status bar; the single source of shape) */
export function examMetaLine(exam: Exam): string {
  const limit = exam.minutes > 0 ? t('{0} min', exam.minutes) : t('No time limit')
  return t(EXAM_KIND_LABEL[exam.kind]) + ' · ' + t(EXAM_LEVEL_LABEL[exam.level]) + ' · ' + limit
}

/** Duration row: 12 min 30 s; under a minute only seconds are written */
export function formatDuration(ms: number): string {
  const total = Math.max(0, Math.round(ms / 1000))
  const min = Math.floor(total / 60)
  const sec = total % 60
  return min > 0 ? t('{0}m {1}s', min, sec) : t('{0}s', sec)
}

/** What a paper presents as in the UI (decided by the **latest attempt**) */
export type ExamPhase = 'unattempted' | 'ongoing' | 'submitted' | 'graded' | 'abandoned'

export function examPhase(exam: Exam): ExamPhase {
  const last = exam.attempts[exam.attempts.length - 1]
  return last ? last.status : 'unattempted'
}

export const EXAM_PHASE_LABEL: Record<ExamPhase, string> = {
  unattempted: 'Not taken',
  ongoing: 'In progress',
  submitted: 'Awaiting grade',
  graded: 'Graded',
  abandoned: 'Abandoned',
}

/** Whether an attempt exists — decides the confirm tier on delete (an attempted one must list what gets deleted along with it) */
export function examAttempted(exam: Exam): boolean {
  return exam.attempts.length > 0
}

/**
 * Whether this paper may be deleted by the **Agent** (api.exam.delete goes through this path).
 * Deletable returns null; non-deletable returns "why not" — that sentence goes back to the model
 * verbatim, so it is plain language.
 *
 * The judgment lives here, not in the workspace: this is the "never delete the user's things"
 * rule, worth pinning down line by line with Node probes (see the exam-authoring section of
 * scripts/agent-ops.test.ts).
 *
 * **An attempted paper cannot be deleted by the Agent**: it is a learning record (answers,
 * per-question time, screen blurs, grading, mistake explanations); whether to sweep it along is
 * the user's call — in the floating group's paper list they see "what gets deleted along with it"
 * and confirm a second time. Unattempted blank papers (including botched drafts) are still cleaned
 * up by the Agent freely, no need to bother the user.
 */
export function examDeleteBlock(exam: Exam): string | null {
  if (!exam.attempts.length) return null
  if (exam.attempts.some((a) => a.status === 'ongoing')) return 'An attempt for this exam is in progress'
  return (
    'This paper already has ' + exam.attempts.length + ' attempt record(s) (answers, grading, and mistake explanations are inside). ' +
    'If it must be deleted, ask the user to delete it in the exam list — that lists what else will be deleted and asks for confirmation'
  )
}


/**
 * The load api.exam.read() returns to the model (stringified JSON).
 *
 * Two reasons to pull it into a pure function: there are several branches (no paper / draft /
 * submitted for grading / graded each with its own wording), and it is the model's only basis
 * for judging "what can be done now"; also the "no paper is itself an answer" shape must be
 * pin-downable by Node probes — that used to be the branch judged as "call failed".
 *
 * One deliberate shape choice: the full questions are given for the **latest attempt** (field
 * `questions`), while `history` lists every paper for this knowledge point with its id and status —
 * api.exam.delete({ id }) names by id; giving only the latest would leave old drafts uncleaned.
 */
/** Overtime settled on submit / abandon: ending within the limit is 0; an untimed paper is always 0 */
export function attemptOvertimeMs(exam: Exam, attempt: ExamAttempt, endedAt: number): number {
  if (exam.minutes <= 0) return 0
  return Math.max(0, endedAt - (attempt.startedAt + exam.minutes * 60_000))
}

/** Absolute deadline moment; untimed returns null (the exam window decides whether to count down from this) */
export function attemptDeadline(exam: Exam, attempt: ExamAttempt): number | null {
  return exam.minutes > 0 ? attempt.startedAt + exam.minutes * 60_000 : null
}

/** Time used (ms); while still sitting the exam, count up to now */
export function attemptDurationMs(attempt: ExamAttempt, now = Date.now()): number {
  return Math.max(0, (attempt.endedAt ?? now) - attempt.startedAt)
}

/**
 * Pass line: 60% of the paper score.
 * This is a different line from attempt.passed written by Agent grading (= full mastery): passing
 * is a paper-score matter, no need to wait for the Agent's verdict.
 */
export const EXAM_PASS_RATIO = 0.6

export function attemptScore(attempt: ExamAttempt | undefined): number {
  return (attempt?.results ?? []).reduce((s, r) => s + r.score, 0)
}


/** Summary of one attempt: used by list and history tip; the model sees only this layer (when there are too many questions, not all need reading) */
export interface AttemptBrief {
  id: string
  status: AttemptStatus
  startedAt: number
  endedAt?: number
  /** Time used (ms); while still sitting the exam, count up to now */
  durationMs: number
  /** Overtime settled on submit / abandon; 0 while still sitting */
  overtimeMs: number
  /** How many inputs arrived after the time limit */
  overtimeInputs: number
  /** Screen-blur count and total duration */
  blurCount: number
  blurMs: number
  /** Open-book only: material picks that did not match the active blank (zero for closed-book) */
  matchErrorCount: number
  /** Score after grading; null when not graded */
  score: number | null
  total: number
  answered: number
  questionCount: number
  forceSubmit: boolean
  hasExplanation: boolean
}

export function attemptBrief(exam: Exam, attempt: ExamAttempt, now = Date.now()): AttemptBrief {
  const blurs = attempt.blurs ?? []
  return {
    id: attempt.id,
    status: attempt.status,
    startedAt: attempt.startedAt,
    ...(attempt.endedAt ? { endedAt: attempt.endedAt } : {}),
    durationMs: attemptDurationMs(attempt, now),
    overtimeMs: attempt.overtimeMs ?? 0,
    overtimeInputs: attempt.inputs.filter((x) => x.overtime).length,
    blurCount: blurs.length,
    blurMs: blurs.reduce((s, b) => s + b.ms, 0),
    matchErrorCount: (attempt.matchErrors ?? []).length,
    score: attempt.results ? attemptScore(attempt) : null,
    total: examTotalPoints(exam),
    answered: exam.questions.filter((q) => hasAnswerValue(attempt.answers.find((x) => x.questionId === q.id))).length,
    questionCount: exam.questions.length,
    forceSubmit: attempt.forceSubmit,
    hasExplanation: !!attempt.explanation,
  }
}

/** Which questions this attempt got wrong (meaningful only after grading) — raw material for mistake explanations and weak-point judgment */
export function wrongQuestions(
  exam: Exam,
  attempt: ExamAttempt,
): Array<{ questionId: string; stem: string; type: ExamQuestionType; comment?: string }> {
  const out: Array<{ questionId: string; stem: string; type: ExamQuestionType; comment?: string }> = []
  for (const q of exam.questions) {
    const r = attempt.results?.find((x) => x.questionId === q.id)
    if (!r || r.correct === true) continue
    out.push({ questionId: q.id, stem: q.stem, type: q.type, ...(r.comment ? { comment: r.comment } : {}) })
  }
  return out
}

/** Past attempts (newest to oldest), with the questions that attempt got wrong — "where he repeatedly slips" is what marks a weak point */
export function attemptHistory(
  exams: Exam[],
  limit = 20,
): Array<{ exam: Exam; attempt: ExamAttempt; weak: Array<{ questionId: string; stem: string }> }> {
  return exams
    .flatMap((exam) => exam.attempts.map((attempt) => ({ exam, attempt, weak: wrongQuestions(exam, attempt) })))
    .sort((a, b) => b.attempt.startedAt - a.attempt.startedAt)
    .slice(0, Math.max(0, limit))
}

const isoDate = (ms: number): string => new Date(ms).toISOString().slice(0, 10)

/**
 * The load api.exam.read() returns to the model (stringified JSON).
 *
 * Two reasons to pull it into a pure function: there are several branches (no paper / drafted
 * but unattempted / ongoing / submitted / graded / abandoned, each with its own wording), and it
 * is the model's only basis for judging "what can be done now"; also the "no paper is itself an
 * answer" shape must be pin-downable by Node probes — that used to be the branch judged as "call
 * failed".
 *
 * One deliberate shape choice: the full questions are given only for the **attempt in view**
 * (field `questions`), while `history` lists this knowledge point's past attempts — grading and
 * mistake explanations both read history: "where he slipped this time" and "where he repeatedly
 * slips" are two different sentences, the latter being the weak point. Each history entry carries
 * `weak` (the questions that attempt got wrong), so the model finds patterns without reading every
 * paper.
 */
export function examReadPayload(input: {
  /** Every paper for this knowledge point, sorted by creation time ascending (same as in the store); pass an empty array if none */
  exams: Exam[]
  /** Child knowledge: may draw material from these when composing the paper */
  childNodes: Array<{ title: string; description: string }>
  /** The attempt in view; omitted = the latest attempt of the newest paper */
  attemptId?: string
  /** Now (ms): the ongoing attempt counts time used from it; injected for testing */
  now?: number
  /** Question pagination: which question to start from (0-based); omitted = 0 */
  offset?: number
  /** How many questions per page; omitted = 30. Grading goes question by question; the page tail tells where the next page starts */
  limit?: number
}): string {
  const { exams, childNodes, attemptId } = input
  const now = input.now ?? Date.now()
  if (!exams.length) {
    return JSON.stringify({
      status: 'none',
      note:
        'This knowledge point has no exams yet. To create one: api.node.create({ kind: \'exam\', title, parentId: nodeUuid }) to get a uuid, ' +
        'then await api.node.update(uuid, { data: { examKind, level, minutes, questions } }) (see api.node.help(\'exam\') for question format). ' +
        'examKind accepts quiz (untimed) / test / exam / openbook (fill-only, untimed by default, answers are verbatim material snippets); minutes is the limit (minutes), ' +
        'must be at least question count × ' + EXAM_MINUTES_PER_QUESTION + '; omit it for quizzes and open-book papers. ' +
        'If you do not know the user\'s preferred kind or difficulty yet, ask once with api.ask instead of deciding for them.',
    })
  }

  const withAttempt = attemptId ? exams.find((e) => e.attempts.some((a) => a.id === attemptId)) : undefined
  const paper =
    withAttempt ??
    exams.reduce((best, e) => (e.createdAt >= best.createdAt ? e : best), exams[0])
  const attempt = attemptId
    ? paper.attempts.find((a) => a.id === attemptId)
    : paper.attempts[paper.attempts.length - 1]

  const brief = attempt ? attemptBrief(paper, attempt, now) : null
  /*
   * Pagination is the default: a 50-question paper with options / reference answers / rubric
   * could swallow half the context window in one pass. A small paper (≤30 questions) is still
   * given in full; a large one is read page by page, guided by nextOffset at the page tail.
   */
  const totalQuestions = paper.questions.length
  const limit = Math.max(1, Math.min(Math.round(input.limit ?? 30), totalQuestions || 1))
  const offset = Math.max(0, Math.min(Math.round(input.offset ?? 0), Math.max(0, totalQuestions - 1)))
  const page = paper.questions.slice(offset, offset + limit)
  const questions = page.map((q, i) => {
    const a = attempt?.answers.find((x) => x.questionId === q.id)
    const r = attempt?.results?.find((x) => x.questionId === q.id)
    return {
      index: offset + i + 1,
      id: q.id,
      type: q.type,
      stem: q.stem,
      ...(q.tags?.length ? { tags: q.tags } : {}),
      options: q.options,
      referenceAnswer: q.answer,
      rubric: q.rubric,
      points: q.points,
      ...(attempt
        ? {
            userAnswer: {
              value: normalizeAnswerValues(q, a?.value ?? []),
              text: a?.text ?? '',
              ...(a?.image ? { image: a.image } : {}),
              ...(a?.rawImage ? { rawImage: a.rawImage } : {}),
            },
            systemGraded: r ? { correct: r.correct, score: r.score } : undefined,
            needYourGrading: r ? r.correct === null : isAutoGradable(q) === false,
            ...(attempt.inputs.some((x) => x.questionId === q.id && x.overtime)
              ? { answeredAfterTimeUp: true }
              : {}),
          }
        : {}),
    }
  })
  const nextOffset = offset + page.length < totalQuestions ? offset + page.length : null

  const history = attemptHistory(exams).map(({ exam, attempt: a, weak }) => {
    const b = attemptBrief(exam, a, now)
    return {
      examId: exam.id,
      attemptId: a.id,
      title: exam.title,
      kind: exam.kind,
      level: exam.level,
      at: isoDate(a.startedAt),
      status: a.status,
      minutes: Math.round(b.durationMs / 60_000),
      ...(b.score === null ? {} : { score: b.score + '/' + b.total }),
      ...(b.overtimeMs > 0 ? { overtimeMin: Math.round(b.overtimeMs / 60_000) } : {}),
      ...(b.blurCount ? { blurCount: b.blurCount, blurMin: Math.round(b.blurMs / 60_000) } : {}),
      ...(b.matchErrorCount ? { matchErrorCount: b.matchErrorCount } : {}),
      ...(weak.length ? { weak: weak.map((w) => w.stem.replace(/\s+/g, ' ').slice(0, 40)) } : {}),
    }
  })

  const status = attempt ? attempt.status : 'unattempted'
  const got = attemptScore(attempt)
  return JSON.stringify(
    {
      status,
      paper: {
        id: paper.id,
        title: paper.title,
        kind: paper.kind,
        level: paper.level,
        minutes: paper.minutes,
        questionCount: paper.questions.length,
        totalPoints: examTotalPoints(paper),
        createdAt: isoDate(paper.createdAt),
      },
      ...(brief
        ? {
            attempt: {
              ...brief,
              startedAt: new Date(brief.startedAt).toISOString().slice(0, 16).replace('T', ' '),
              ...(brief.endedAt ? { endedAt: new Date(brief.endedAt).toISOString().slice(0, 16).replace('T', ' ') } : {}),
            },
          }
        : {}),
      ...(attempt
        ? {
            record: {
              node: `att-${attempt.id.replace(/[^0-9a-zA-Z-]+/g, '-')}`,
              kind: 'html',
              note:
                'The full record of this attempt is an HTML node under the exam node, not exam data: the paper (questions/points) is on the exam, ' +
                'while answers, grading, and explanations live in this record. Read with api.exam.read, write with api.exam.grade / api.exam.explain; ' +
                'the HTML is regenerated after writes — do not hand-write data files.',
              paths: {
                status: `#${attempt.id}.status`,
                score: `#${attempt.id}.score`,
                summary: `#${attempt.id}.summary`,
                explanation: `#${attempt.id}.explanation`,
                question: `#${attempt.id}.q<index>.result.{score|correct|comment}`,
              },
            },
          }
        : {}),
      totalPapers: exams.length,
      ...(attempt?.handwrittenImages?.length ? { handwrittenImages: attempt.handwrittenImages } : {}),
      questionPage: {
        offset,
        limit,
        returned: questions.length,
        total: totalQuestions,
        nextOffset,
        ...(nextOffset === null
          ? {}
          : {
              note:
                'Returned only questions ' + (offset + 1) + '–' + (offset + questions.length) + ' this time. Grade question by question; ' +
                'continue api.exam.read({ attemptId, offset: ' + nextOffset + ', limit: ' + limit + ' }) to read the rest before submitting results.',
            }),
      },
      questions,
      history,
      childNodes,
      ...(status === 'unattempted'
        ? {
            note:
              'This exam is ready and has not been attempted. Do not start the exam for the learner — they click "Exam → Take exam" in the UI. ' +
              'If this is a discarded draft, delete it with api.exam.delete({ id: "' + paper.id + '" }).',
          }
        : {}),
      ...(status === 'ongoing'
        ? { note: 'This attempt is in progress (started at attempt.startedAt above). Do not grade or explain yet; wait for submission.' }
        : {}),
      ...(status === 'submitted'
        ? {
            gradingNote:
              (attempt?.handwrittenImages?.length || paper.questions.some((q) => attempt?.answers.some((x) => x.questionId === q.id && x.image))
                ? '📷 The learner submitted photos of handwritten answers (total ' + (attempt?.handwrittenImages?.length ?? 1) + ', see handwrittenImages). ' +
                  'Please grade:\n' +
                  '① Straighten and crop to questions:\n' +
                  '   - If a photo is sideways or upside down, call api.exam.rotateSheet({ sheetIndex: 0, degrees: 90 }) to rotate clockwise; you will receive the upright image on the next hop;\n' +
                  '   - Before cropping, call api.exam.previewCrop({ questionId, box: [ymin, xmin, ymax, xmax], sourceImage: 0 }) to inspect the red box and confirm text is not cut off and neighboring questions are not included; adjust coordinates and previewCrop again if needed;\n' +
                  '   - Once correct, call api.exam.cropAnswer({ questionId, box, sourceImage: 0 }) to crop and attach to the matching question on the exam copy.\n' +
                  '② Grade each question: api.exam.grade({ attemptId: "' + (attempt?.id ?? '') + '", passed, summary, results: [{ questionId, correct, score, comment, userAnswer }] }). Review and grade every question (single/multiple/truefalse/fill/short) yourself from the handwriting, and put the recognized handwritten answer in userAnswer.\n' +
                  '③ Mistake explanation: api.exam.explain({ content: "…markdown…", attemptId: "' + (attempt?.id ?? '') + '" }).\n\n'
                : 'The learner has submitted; complete this attempt in two steps:\n' +
                  '① Grade each question: api.exam.grade({ attemptId: "' + (attempt?.id ?? '') + '", passed, summary, results: [{ questionId, correct, score, comment }] }). ' +
                  'Give a comment for every wrong answer (including single/multiple/truefalse/fill, not only short-answer); add explanations for objective questions the system already graded.\n' +
                  '② Write the mistake explanation: first inspect weak in history above (questions repeatedly missed) and the attempt records ' +
                  '(overtimeMin, blurCount, dwell — repeated answer changes, long time on one question, overtime are all signals), ' +
                  'identify weak areas, explain specifically, then write via api.exam.explain({ content: "…markdown…", attemptId: "' + (attempt?.id ?? '') + '" }).\n' +
                  'Explain "why it is wrong and how to think next time", not a copy of the reference answer; call out repeated mistakes from history directly.'),
          }
        : {}),
      ...(status === 'graded'
        ? {
            note: attempt?.explanation
              ? 'This attempt has been graded and has a mistake explanation.'
              : 'This attempt has been graded but still lacks a mistake explanation: check weak in history for repeated mistakes and add it via api.exam.explain.',
            score: got + '/' + examTotalPoints(paper),
            summary: attempt?.summary ?? '',
            passed: attempt?.passed === true,
          }
        : {}),
      ...(status === 'abandoned'
        ? {
            note:
              'This attempt was abandoned (scored 0, no grading or explanation — this is the user\'s choice; do not fill them in). ' +
              'To retake, the user clicks "Exam" in the exam list; do not start it for them.',
            score: '0/' + examTotalPoints(paper),
          }
        : {}),
    },
    null,
    2,
  )
}
export const QUESTION_TYPE_LABEL: Record<ExamQuestionType, string> = {
  single: 'Single choice',
  multiple: 'Multiple choice',
  truefalse: 'True / false',
  fill: 'Fill in the blank',
  short: 'Short answer',
}

/**
 * Question-type mix in plain words (e.g. "single 6 / multiple 2 / truefalse 2").
 * Carried in the authoring receipt: after the model writes judge, the receipt shows the
 * truefalse type — this is its only chance to confirm "what its written type was recognized as".
 */
export function questionsMix(questions: ExamQuestion[]): string {
  const count = new Map<ExamQuestionType, number>()
  for (const q of questions) count.set(q.type, (count.get(q.type) ?? 0) + 1)
  return [...count.entries()].map(([t, n]) => QUESTION_TYPE_LABEL[t] + ' ' + n).join(' / ')
}

/** Normalize paper kind / level; invalid values fall back to the default */
export function normalizeKind(raw: unknown): ExamKind {
  return EXAM_KINDS.includes(raw as ExamKind) ? (raw as ExamKind) : 'quiz'
}
export function normalizeLevel(raw: unknown): ExamLevel {
  return EXAM_LEVELS.includes(raw as ExamLevel) ? (raw as ExamLevel) : 'medium'
}
