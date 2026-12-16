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
  const floor = examMinutesFloor(questionCount)
  const n = typeof raw === 'number' ? raw : Number(raw)
  if (!Number.isFinite(n) || n <= 0) {
    return {
      ok: false,
      message:
        '这份试卷要有时限：minutes 写整数分钟。下限是**题目数 × ' + EXAM_MINUTES_PER_QUESTION + '** = ' +
        floor + ' 分钟（' + questionCount + ' 题）——那只是地板，请按题量与难度认真估一个' +
        '（要写过程、要计算的题都要多留时间）。随堂小测（kind: "quiz"）不用给：它不限时。',
    }
  }
  const minutes = Math.round(n)
  if (minutes < floor) {
    return {
      ok: false,
      message:
        'minutes ' + minutes + ' 太短：' + questionCount + ' 题的下限是 ' + floor + ' 分钟（每题至少 ' +
        EXAM_MINUTES_PER_QUESTION + ' 分钟）。重新估一个，例如 ' + Math.ceil(floor * 1.3) + ' 分钟。',
    }
  }
  return { ok: true, minutes }
}

/** Fallback time limit for loading / migration: old papers have no minutes, backfill 1.5× the floor */
export function fallbackMinutes(kind: ExamKind, questionCount: number): number {
  if (kind === 'quiz') return 0
  return Math.max(EXAM_MINUTES_PER_QUESTION, Math.ceil(examMinutesFloor(questionCount) * 1.5))
}

export const EXAM_KINDS: ExamKind[] = ['quiz', 'test', 'exam']
export const EXAM_LEVELS: ExamLevel[] = ['easy', 'medium', 'hard', 'extreme']

export const EXAM_KIND_LABEL: Record<ExamKind, string> = {
  quiz: '随堂小测',
  test: '小考',
  exam: '大考',
}

/** Question-count scale per kind (written into the prompt for the Agent to gauge) */
export const EXAM_KIND_SIZE: Record<ExamKind, string> = {
  quiz: '10 题左右',
  test: '20~30 题',
  exam: '40 题以上',
}

export const EXAM_LEVEL_LABEL: Record<ExamLevel, string> = {
  easy: '简易',
  medium: '中等',
  hard: '难',
  extreme: '极难',
}

/** The paper's row in the list: kind · level · time limit (used by list, copy tab, status bar; the single source of shape) */
export function examMetaLine(exam: Exam): string {
  const limit = exam.minutes > 0 ? t('{0} 分钟', exam.minutes) : t('不限时')
  return t(EXAM_KIND_LABEL[exam.kind]) + ' · ' + t(EXAM_LEVEL_LABEL[exam.level]) + ' · ' + limit
}

/** Duration row: 12 min 30 s; under a minute only seconds are written */
export function formatDuration(ms: number): string {
  const total = Math.max(0, Math.round(ms / 1000))
  const min = Math.floor(total / 60)
  const sec = total % 60
  return min > 0 ? t('{0} 分 {1} 秒', min, sec) : t('{0} 秒', sec)
}

/** What a paper presents as in the UI (decided by the **latest attempt**) */
export type ExamPhase = 'unattempted' | 'ongoing' | 'submitted' | 'graded' | 'abandoned'

export function examPhase(exam: Exam): ExamPhase {
  const last = exam.attempts[exam.attempts.length - 1]
  return last ? last.status : 'unattempted'
}

export const EXAM_PHASE_LABEL: Record<ExamPhase, string> = {
  unattempted: '未考',
  ongoing: '正在考',
  submitted: '待判分',
  graded: '已判分',
  abandoned: '已放弃',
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
  if (exam.attempts.some((a) => a.status === 'ongoing')) return '这一次考试正在考'
  return (
    '这份卷子已经有 ' + exam.attempts.length + ' 次考试记录（作答、判分与错题讲解都在里面）。' +
    '要删就让用户在试卷列表里删——那里会列清楚连带删掉什么，并让他二次确认'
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
        '这个知识点还没有任何试卷。要出题就两步：api.node.create({ kind: \'exam\', title, parentId: 节点uuid }) 拿到 uuid，' +
        '再 await api.node.update(uuid, { data: { examKind, level, minutes, questions } })（题目格式先 api.node.help(\'exam\') 看）。' +
        'examKind 认 quiz（随堂小测，不限时）/ test（小考）/ exam（大考）；minutes 是时限（分钟），' +
        '不得低于**题目数 × ' + EXAM_MINUTES_PER_QUESTION + '**，小测不用给。' +
        '还不知道用户想要哪种、什么难度，就先 api.ask 问一次（见系统提示词的出卷一节），别替他决定。',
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
      options: q.options,
      referenceAnswer: q.answer,
      rubric: q.rubric,
      points: q.points,
      ...(attempt
        ? {
            userAnswer: {
              value: a?.value ?? [],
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
                '这一次作答的完整记录是**试卷节点下面的一枚 HTML 节点**，不是试卷数据：卷面（题目/分值）在试卷上，' +
                '作答、判分、讲解都在这份记录上。读它用 api.exam.read，写它用 api.exam.grade / api.exam.explain，' +
                '写完 HTML 会重新生成，不要手写数据文件。',
              paths: {
                status: `#${attempt.id}.status`,
                score: `#${attempt.id}.score`,
                summary: `#${attempt.id}.summary`,
                explanation: `#${attempt.id}.explanation`,
                question: `#${attempt.id}.q<序号>.result.{score|correct|comment}`,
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
                '本次只回了第 ' + (offset + 1) + '–' + (offset + questions.length) + ' 题。判分要逐题，' +
                '继续 api.exam.read({ attemptId, offset: ' + nextOffset + ', limit: ' + limit + ' }) 读完再交 results。',
            }),
      },
      questions,
      history,
      childNodes,
      ...(status === 'unattempted'
        ? {
            note:
              '这份卷子出好了、还没考过。**你不要替学习者开考**——他在界面上点「试卷 → 考试」进考试窗口。' +
              '若这份是废稿，用 api.exam.delete({ id: "' + paper.id + '" }) 删掉。',
          }
        : {}),
      ...(status === 'ongoing'
        ? { note: '这一次考试**正在进行**（开考于上面的 attempt.startedAt）。不要判分、不要讲解，等交卷。' }
        : {}),
      ...(status === 'submitted'
        ? {
            gradingNote:
              (attempt?.handwrittenImages?.length || paper.questions.some((q) => attempt?.answers.some((x) => x.questionId === q.id && x.image))
                ? '📷 学习者提交了手机拍摄的手写答案图片（共 ' + (attempt?.handwrittenImages?.length ?? 1) + ' 份，见 handwrittenImages）。' +
                  '请完成阅卷：\n' +
                  '① 方向转正与裁切贴题：\n' +
                  '   - 若拍照方向横置或颠倒，先调 api.exam.rotateSheet({ sheetIndex: 0, degrees: 90 }) 顺时针转正，转正后你将在下一跳直接收到正向图片；\n' +
                  '   - 裁切前调用 api.exam.previewCrop({ questionId, box: [ymin, xmin, ymax, xmax], sourceImage: 0 }) 审查红框，确认文字未被截断、未多截邻题；若有偏差微调坐标再次 previewCrop；\n' +
                  '   - 确认无误后调用 api.exam.cropAnswer({ questionId, box, sourceImage: 0 }) 正式裁切并贴在试卷副本对应题目上。\n' +
                  '② 逐题判分：api.exam.grade({ attemptId: "' + (attempt?.id ?? '') + '", passed, summary, results: [{ questionId, correct, score, comment, userAnswer }] })。全部题目（含单选/多选/对错/填空/简答）由你根据手写内容亲自审阅判分，识别到的手写答案填入 userAnswer。\n' +
                  '③ 错题讲解：api.exam.explain({ content: "…markdown…", attemptId: "' + (attempt?.id ?? '') + '" })。\n\n'
                : '学习者已交卷，请**两步走完这一次**：\n' +
                  '① 逐题判分：api.exam.grade({ attemptId: "' + (attempt?.id ?? '') + '", passed, summary, results: [{ questionId, correct, score, comment }] })。' +
                  '每一道答错的题都要给 comment（单选/多选/对错/填空也一样，不能只讲简答题），系统已判好的客观题也请补上讲解。\n' +
                  '② 写错题讲解：先看上面 history 里的 **weak**（历次考错的题）与 attempt 里的记录' +
                  '（overtimeMin 超时、blurCount 切屏、dwell 单题耗时——反复改答案、在某题上耗很久、超时作答都是信号），' +
                  '判断他的薄弱项，针对性讲解，然后 api.exam.explain({ content: "…markdown…", attemptId: "' + (attempt?.id ?? '') + '" }) 写上。\n' +
                  '讲解要落到「他为什么错、下次怎么想」，别把参考答案抄一遍；历史里反复出现的同一个错法要正面点出来。'),
          }
        : {}),
      ...(status === 'graded'
        ? {
            note: attempt?.explanation
              ? '这一次已经判过分、也写过错题讲解了。'
              : '这一次已经判过分了，但还缺错题讲解：看 history 的 weak 找反复错的点，用 api.exam.explain 补上。',
            score: got + '/' + examTotalPoints(paper),
            summary: attempt?.summary ?? '',
            passed: attempt?.passed === true,
          }
        : {}),
      ...(status === 'abandoned'
        ? {
            note:
              '这一次考试**被放弃了**（记 0 分，没有判分也没有错题讲解——这是用户的选择，不要补）。' +
              '想再考一次由用户在试卷列表里点「考试」，你不要替他开考。',
            score: '0/' + examTotalPoints(paper),
          }
        : {}),
    },
    null,
    2,
  )
}
export const QUESTION_TYPE_LABEL: Record<ExamQuestionType, string> = {
  single: '单选题',
  multiple: '多选题',
  truefalse: '对错题',
  fill: '填空题',
  short: '简答题',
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
