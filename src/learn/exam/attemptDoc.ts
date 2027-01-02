/**
 * The **document tree** of one attempt (attempt doc) and its HTML form.
 *
 * Why this layer exists (per the 2026-12-15 decision):
 * 1. **The exam node stores no answer content anymore.** The answer record is a standalone thing,
 *    living in one `.html` file node under the exam node — opening it shows "how this paper was
 *    answered this time, what score was given, where the mistakes are, what the explanation says",
 *    separate from the paper itself (the exam body).
 * 2. The record is not a string slapped together ad hoc, but a **document tree**: the paper's
 *    render structure (stem, options, images, points — the same set drawn in the exam window) +
 *    this attempt's answers + grading + explanation, one block per question. Every position in the
 *    tree has a stable path (`q3.answer`, `q3.result.score`, `q3.comment`…); the agent's read /
 *    write interface speaks in these paths, with no need to guess the HTML shape.
 * 3. After grading, the tree is serialized into HTML and written to that file node. During the
 *    draft phase (from start to grading) the same HTML is written, just without score and
 *    explanation yet — the record must survive closing the window midway.
 *
 * One discipline: **the tree is the single source of truth; HTML is its render result.** On read-back
 * the embedded JSON in the HTML (`<script id="unyra-attempt" type="application/json">`) wins; the
 * table a person sees is only its projection. Hand-editing the HTML body does not change the data
 * (to change it, edit the JSON or use the API to change the tree).
 */
import type { Exam, ExamAttempt, ExamMatchError, ExamQuestion, ExamResultItem } from './types'
import { attemptScore } from './view'
import { examTotalPoints } from './grade'
import { normalizeContentText, optionLetterOf } from './optionContent'
import { getLocale, t } from '../../i18n'
import { Marked } from 'marked'
import markedKatex from 'marked-katex-extension'

export const ATTEMPT_DOC_VERSION = 1
/** Id of the machine-readable payload in the HTML: only this is recognized on read-back */
export const ATTEMPT_DOC_SCRIPT_ID = 'unyra-attempt'

/** One block of a question in the attempt document */
export interface AttemptDocQuestion {
  /** Question id: q1, q2… (the id in the paper; grading and explanation reference questions by it) */
  id: string
  index: number
  type: ExamQuestion['type']
  points: number
  stem: string
  tags?: string[]
  options?: Array<{ id: string; text: string }>
  referenceAnswer?: string[]
  rubric?: string
  /** Stem image (full SVG source) */
  image?: string
  answer: {
    value: string[]
    text?: string
    image?: string
    rawImage?: string
    /** Cumulative time on this question (ms) and number of inputs: grading looks at "hesitation" */
    dwellMs?: number
    inputs?: number
    overtime?: boolean
  }
  result?: {
    correct: boolean | null
    score: number
    maxScore: number
    by: 'system' | 'agent'
    comment?: string
    croppedAnswerImage?: string
  }
}

export interface AttemptDoc {
  version: number
  examId: string
  attemptId: string
  title: string
  examKind: Exam['kind']
  level: Exam['level']
  minutes: number
  status: ExamAttempt['status']
  startedAt: number
  endedAt?: number
  overtimeMs?: number
  forceSubmit: boolean
  /** Open-book matching mistakes (wrong material picks / manual entries); kept with the attempt so a reload still records them */
  matchErrors?: ExamMatchError[]
  handwrittenImages?: string[]
  summary?: string
  passed?: boolean
  explanation?: string
  score: number
  total: number
  questions: AttemptDocQuestion[]
}

/** Paper + one attempt → document tree. The paper structure uses the same set rendered by the exam window (questions already normalized) */
export function buildAttemptDoc(exam: Exam, attempt: ExamAttempt): AttemptDoc {
  const questions: AttemptDocQuestion[] = exam.questions.map((q, i) => {
    const a = attempt.answers.find((x) => x.questionId === q.id)
    const r = attempt.results?.find((x) => x.questionId === q.id)
    return {
      id: q.id,
      index: i + 1,
      type: q.type,
      points: q.points,
      stem: q.stem,
      ...(q.tags?.length ? { tags: [...q.tags] } : {}),
      ...(q.options?.length ? { options: q.options.map((o) => ({ id: o.id, text: o.text })) } : {}),
      ...(q.answer?.length ? { referenceAnswer: q.answer } : {}),
      ...(q.rubric ? { rubric: q.rubric } : {}),
      ...(q.image ? { image: q.image } : {}),
      answer: {
        value: a?.value ?? [],
        ...(a?.text ? { text: a.text } : {}),
        ...(a?.image ? { image: a.image } : {}),
        ...(a?.rawImage ? { rawImage: a.rawImage } : {}),
        ...(attempt.dwell[q.id] ? { dwellMs: attempt.dwell[q.id] } : {}),
        inputs: attempt.inputs.filter((x) => x.questionId === q.id).length,
        ...(attempt.inputs.some((x) => x.questionId === q.id && x.overtime) ? { overtime: true } : {}),
      },
      ...(r
        ? {
            result: {
              correct: r.correct,
              score: r.score,
              maxScore: r.maxScore,
              by: r.by,
              ...(r.comment ? { comment: r.comment } : {}),
              ...(r.croppedAnswerImage ? { croppedAnswerImage: r.croppedAnswerImage } : {}),
            },
          }
        : {}),
    }
  })
  return {
    version: ATTEMPT_DOC_VERSION,
    examId: exam.id,
    attemptId: attempt.id,
    title: exam.title,
    examKind: exam.kind,
    level: exam.level,
    minutes: exam.minutes,
    status: attempt.status,
    startedAt: attempt.startedAt,
    ...(attempt.endedAt ? { endedAt: attempt.endedAt } : {}),
    ...(attempt.overtimeMs ? { overtimeMs: attempt.overtimeMs } : {}),
    forceSubmit: attempt.forceSubmit,
    ...(attempt.matchErrors?.length ? { matchErrors: attempt.matchErrors } : {}),
    ...(attempt.handwrittenImages?.length ? { handwrittenImages: attempt.handwrittenImages } : {}),
    ...(attempt.summary ? { summary: attempt.summary } : {}),
    ...(attempt.passed !== undefined ? { passed: attempt.passed } : {}),
    ...(attempt.explanation ? { explanation: attempt.explanation } : {}),
    score: attemptScore(attempt),
    total: examTotalPoints(exam),
    questions,
  }
}

/** Document tree → paper (grading needs only questions / points / time limit; the answer is reassembled by attemptFromDoc) */
export function paperOfAttemptDoc(doc: AttemptDoc): Exam {
  return {
    id: doc.examId,
    nodeId: '',
    goalId: '',
    title: doc.title,
    kind: doc.examKind,
    level: doc.level,
    minutes: doc.minutes,
    questions: doc.questions.map((q) => ({
      id: q.id,
      type: q.type,
      stem: q.stem,
      ...(q.tags?.length ? { tags: [...q.tags] } : {}),
      ...(q.options?.length ? { options: q.options } : {}),
      ...(q.referenceAnswer?.length ? { answer: q.referenceAnswer } : {}),
      ...(q.rubric ? { rubric: q.rubric } : {}),
      ...(q.image ? { image: q.image } : {}),
      points: q.points,
    })),
    createdAt: doc.startedAt,
    attempts: [],
  }
}

/** Document tree → legacy-shape single attempt (UI and workflows still read it that way) */
export function attemptFromAttemptDoc(doc: AttemptDoc): ExamAttempt {
  const results: ExamResultItem[] = []
  for (const q of doc.questions) {
    if (!q.result) continue
    results.push({
      questionId: q.id,
      correct: q.result.correct,
      score: q.result.score,
      maxScore: q.result.maxScore,
      by: q.result.by,
      ...(q.result.comment ? { comment: q.result.comment } : {}),
      ...(q.result.croppedAnswerImage ? { croppedAnswerImage: q.result.croppedAnswerImage } : {}),
    })
  }
  return {
    id: doc.attemptId,
    startedAt: doc.startedAt,
    ...(doc.endedAt ? { endedAt: doc.endedAt } : {}),
    status: doc.status,
    answers: doc.questions
      .filter((q) => q.answer.value.length > 0 || q.answer.text || q.answer.image || q.answer.rawImage)
      .map((q) => ({
        questionId: q.id,
        value: q.answer.value,
        ...(q.answer.text ? { text: q.answer.text } : {}),
        ...(q.answer.image ? { image: q.answer.image } : {}),
        ...(q.answer.rawImage ? { rawImage: q.answer.rawImage } : {}),
      })),
    inputs: doc.questions
      .filter((q) => (q.answer.inputs ?? 0) > 0)
      .map((q) => ({
        questionId: q.id,
        value: q.answer.value,
        ...(q.answer.text ? { text: q.answer.text } : {}),
        at: doc.startedAt,
        ...(q.answer.overtime ? { overtime: true } : {}),
      })),
    dwell: Object.fromEntries(
      doc.questions.filter((q) => (q.answer.dwellMs ?? 0) > 0).map((q) => [q.id, q.answer.dwellMs!]),
    ),
    blurs: [],
    forceSubmit: doc.forceSubmit,
    ...(doc.matchErrors?.length ? { matchErrors: doc.matchErrors } : {}),
    ...(doc.overtimeMs ? { overtimeMs: doc.overtimeMs } : {}),
    ...(doc.handwrittenImages?.length ? { handwrittenImages: doc.handwrittenImages } : {}),
    ...(results.length ? { results } : {}),
    ...(doc.summary ? { summary: doc.summary } : {}),
    ...(doc.passed !== undefined ? { passed: doc.passed } : {}),
    ...(doc.explanation ? { explanation: doc.explanation } : {}),
  }
}

/** Write grades back into the document tree: one block per question, writing score / correct / comment (the agent grading write interface) */
export function writeAttemptGrades(
  doc: AttemptDoc,
  patch: {
    results?: Array<{ questionId?: string; correct?: boolean; score?: number; comment?: string; croppedAnswerImage?: string }>
    summary?: string
    passed?: boolean
  },
): AttemptDoc {
  const byId = new Map(patch.results?.map((r) => [r.questionId, r]) ?? [])
  let score = 0
  const questions = doc.questions.map((q) => {
    const item = byId.get(q.id)
    const next: AttemptDocQuestion = item
      ? {
          ...q,
          result: {
            correct: item.correct ?? (item.score !== undefined ? item.score >= q.points : null),
            score: Math.max(0, Math.min(q.points, item.score ?? q.result?.score ?? 0)),
            maxScore: q.points,
            by: 'agent',
            ...(item.comment ?? q.result?.comment ? { comment: item.comment ?? q.result?.comment } : {}),
            ...(item.croppedAnswerImage ?? q.result?.croppedAnswerImage
              ? { croppedAnswerImage: item.croppedAnswerImage ?? q.result?.croppedAnswerImage }
              : {}),
          },
        }
      : q
    score += next.result?.score ?? 0
    return next
  })
  return {
    ...doc,
    status: 'graded',
    questions,
    score,
    ...(patch.summary !== undefined ? { summary: patch.summary } : {}),
    ...(patch.passed !== undefined ? { passed: patch.passed } : {}),
  }
}

/** Write wrong-question explanation (second write interface): the explanation sits on the document head, and also goes somewhere besides each wrong question's comment */
export function writeAttemptExplanation(doc: AttemptDoc, content: string): AttemptDoc {
  return { ...doc, explanation: content.trim() }
}

/* ---------- Read interface: the path-addressable tree ---------- */

export interface AttemptDocOutline {
  attemptId: string
  title: string
  status: AttemptDoc['status']
  score: number
  total: number
  /** Readable path list: the agent calls grade / explain by it, no need to guess the structure */
  paths: {
    status: string
    score: string
    summary: string
    explanation: string
  }
  questions: Array<{
    path: string
    id: string
    index: number
    type: string
    points: number
    answered: boolean
    score: number | null
    correct: boolean | null
    /** Writable fields for this question */
    write: string[]
  }>
}

/** The document tree's "outline": the layer shown to the agent; with many questions the whole tree need not enter the context */
export function attemptDocOutline(doc: AttemptDoc): AttemptDocOutline {
  return {
    attemptId: doc.attemptId,
    title: doc.title,
    status: doc.status,
    score: doc.score,
    total: doc.total,
    paths: {
      status: `#${doc.attemptId}.status`,
      score: `#${doc.attemptId}.score`,
      summary: `#${doc.attemptId}.summary`,
      explanation: `#${doc.attemptId}.explanation`,
    },
    questions: doc.questions.map((q) => ({
      path: `#${doc.attemptId}.q${q.index}`,
      id: q.id,
      index: q.index,
      type: q.type,
      points: q.points,
      answered: q.answer.value.length > 0 || Boolean(q.answer.text) || Boolean(q.answer.image),
      score: q.result?.score ?? null,
      correct: q.result?.correct ?? null,
      write: ['result.score', 'result.correct', 'result.comment'],
    })),
  }
}

/* ---------- HTML serialization / read-back ---------- */

const ESC: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }
function esc(text: string): string {
  return text.replace(/[&<>"']/g, (c) => ESC[c] ?? c)
}

/* ---------- Body rendering: Markdown + formulas ---------- */

/**
 * Stems, options, and explanations in the attempt record are all Markdown (with LaTeX) — body
 * meant for people, not plain text. **Escaping as-is outputs "bare markdown / bare latex"**
 * (the 2026-12-15 user-reported problem), so this HTML carries its own renderer:
 *
 * - Markdown goes through marked (gfm + breaks, same scheme as the document body);
 * - formulas go through marked-katex, outputting **MathML**: this file is standalone HTML outside
 *   the app, with no access to the app's KaTeX CSS and fonts; MathML is laid out natively by the
 *   browser, zero resource dependency;
 * - hand-written HTML is escaped wholesale (the record file needs no arbitrary tags, and leaves
 *   no injection opening).
 */
const recordMarked = new Marked({ gfm: true, breaks: true })
recordMarked.use(
  markedKatex({
    throwOnError: false,
    nonStandard: true,
    strict: 'ignore',
    output: 'mathml',
    // Same character macros as the document body: so chars KaTeX does not know, like ①②, ★, ✓, do not stack into a blob
    macros: {
      '\u2460': '\\text{\\textcircled{1}}',
      '\u2461': '\\text{\\textcircled{2}}',
      '\u2462': '\\text{\\textcircled{3}}',
      '\u2463': '\\text{\\textcircled{4}}',
      '\u2464': '\\text{\\textcircled{5}}',
      '✓': '\\text{\\checkmark}',
      '★': '\\text{\\bigstar}',
      '•': '\\text{\\bullet}',
      '△': '\\text{\\triangle}',
      '□': '\\text{\\square}',
    },
  }),
)
recordMarked.use({
  renderer: {
    html(token) {
      return esc(token.text)
    },
  },
})

/** Native LaTeX delimiters → the $…$ recognized by marked-katex; also strips an extra layer of backslashes along the way */
function normalizeMath(source: string): string {
  return source
    .replace(/\\\\(?![ \t\r\n])/g, '\\')
    .replace(/\\\[([\s\S]+?)\\\]/g, (_m, body: string) => `\n\n$$\n${String(body).trim()}\n$$\n\n`)
    .replace(/\\\(([\s\S]+?)\\\)/g, (_m, body: string) => `$${String(body).trim()}$`)
}

/** Markdown (with formulas) → HTML */
function rich(text: string): string {
  const source = text.trim()
  if (!source) return ''
  try {
    return recordMarked.parse(normalizeMath(source), { async: false }) as string
  } catch {
    // One record must not go blank entirely because one body fragment failed to parse
    return `<p>${esc(source)}</p>`
  }
}

function clockOf(ms: number): string {
  const d = new Date(ms)
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`
}

const STATUS_TEXT: Record<AttemptDoc['status'], string> = {
  ongoing: 'In progress',
  submitted: 'Submitted · Awaiting grade',
  graded: 'Graded',
  abandoned: 'Abandoned',
}

const TYPE_TEXT: Record<string, string> = {
  single: 'Single choice',
  multiple: 'Multiple choice',
  truefalse: 'True / false',
  fill: 'Fill in the blank',
  short: 'Short answer',
}

/** Answer text for one question: options are shown by display letter as "A. option text" (values may be content or legacy ids) */
function answerTextOf(q: AttemptDocQuestion): string {
  if (q.answer.text) return q.answer.text
  const listSep = getLocale() === 'zh' ? '、' : ', '
  const optionSep = getLocale() === 'zh' ? '；' : '; '
  if (q.answer.value.length) {
    if (!q.options?.length) return q.answer.value.join(listSep)
    return q.answer.value
      .map((value) => {
        const key = normalizeContentText(value)
        const idx = q.options!.findIndex(
          (o) => normalizeContentText(o.text) === key || normalizeContentText(o.id) === key,
        )
        if (idx < 0) return value
        const opt = q.options![idx]
        return `${optionLetterOf(idx)}. ${opt.text}`
      })
      .join(optionSep)
  }
  if (q.answer.image) return t('(Handwritten answer; see attached image)')
  return t('(Not answered)')
}

/**
 * Document tree → standalone HTML.
 *
 * The two readings each have their own reader: the JSON in `<script id="unyra-attempt">` is read
 * by machines (read-back and the agent interface both rely on it); the body below is for people.
 * All styles are inline, so it opens outside the app.
 */
export function attemptDocToHtml(doc: AttemptDoc): string {
  const listSep = getLocale() === 'zh' ? '、' : ', '
  const rows = doc.questions
    .map((q) => {
      const r = q.result
      const verdict =
        !r || r.correct === null
          ? `<span class="tag pending">${esc(t('Not graded'))}</span>`
          : r.correct
            ? `<span class="tag ok">${esc(t('Correct {0}/{1}', r.score, r.maxScore))}</span>`
            : `<span class="tag bad">${esc(t('Incorrect {0}/{1}', r.score, r.maxScore))}</span>`
      const opts = q.options?.length
        ? `<ul class="options">${q.options
            .map((o, index) => `<li><b>${esc(optionLetterOf(index))}</b>${rich(o.text)}</li>`)
            .join('')}</ul>`
        : ''
      const tags = q.tags?.length
        ? `<div class="qtags">${q.tags.map((tag) => `<span>#${esc(tag)}</span>`).join('')}</div>`
        : ''
      const ref = q.referenceAnswer?.length
        ? `<div class="ref"><span>${esc(t('Reference answer'))}</span>${rich(q.referenceAnswer.join(listSep))}</div>`
        : ''
      const comment = r?.comment ? `<div class="comment"><span>${esc(t('Explanation'))}</span>${rich(r.comment)}</div>` : ''
      const meta = [
        t('Question {0}', q.index),
        t(TYPE_TEXT[q.type] ?? q.type),
        t('{0} pts', q.points),
        q.answer.dwellMs ? t('Time {0}s', Math.max(1, Math.round(q.answer.dwellMs / 1000))) : '',
        q.answer.inputs && q.answer.inputs > 1 ? t('Edited {0} times', q.answer.inputs - 1) : '',
        q.answer.overtime ? t('Answered overtime') : '',
      ]
        .filter(Boolean)
        .join(' · ')
      return `<section class="q" id="q${q.index}" data-qid="${esc(q.id)}">
  <header><span class="no">${q.index}</span><span class="meta">${esc(meta)}</span>${verdict}</header>
  <div class="stem">${rich(q.stem)}</div>
  ${tags}
  ${opts}
  <div class="ans"><span>${esc(t('Answer'))}</span>${rich(answerTextOf(q))}</div>
  ${ref}
  ${comment}
</section>`
    })
    .join('\n')

  const summary = doc.summary ? `<div class="summary"><span>${esc(t('Overall'))}</span>${rich(doc.summary)}</div>` : ''
  const explain = doc.explanation
    ? `<article class="explain"><h2>${esc(t('Mistake explanations'))}</h2>${rich(doc.explanation)}</article>`
    : ''
  const payload = JSON.stringify(doc).replace(/</g, '\\u003c')
  const lang = getLocale() === 'zh' ? 'zh-CN' : getLocale()

  return `<!doctype html>
<html lang="${esc(lang)}">
<head>
<meta charset="utf-8">
<meta name="generator" content="unyra exam attempt">
<title>${esc(t('{0} · Attempt record', doc.title))}</title>
<style>
  :root { color-scheme: light; }
  body { margin: 0; padding: 40px 20px 64px; background: #f6f4ee; color: #2c2a26;
    font: 15px/1.75 -apple-system, "Segoe UI", "Microsoft YaHei", system-ui, sans-serif; }
  main { max-width: 780px; margin: 0 auto; background: #fffdf8; border: 1px solid #e5e0d5;
    border-radius: 14px; padding: 28px 30px 34px; box-shadow: 0 18px 44px -30px rgba(44,42,38,.5); }
  h1 { margin: 0 0 6px; font-size: 21px; }
  .head { display: flex; flex-wrap: wrap; gap: 10px 16px; align-items: baseline;
    font-size: 12.5px; color: #6d675c; margin-bottom: 22px; }
  .head b { font-size: 13px; color: #2c2a26; }
  .q { border-top: 1px dashed #e5e0d5; padding: 16px 0 6px; }
  .q header { display: flex; gap: 10px; align-items: center; font-size: 12px; color: #6d675c; }
  .no { display: inline-flex; width: 20px; height: 20px; border-radius: 50%;
    background: #efeadf; color: #4a463d; align-items: center; justify-content: center; font-size: 11px; }
  .meta { flex: 1; }
  .tag { border-radius: 999px; padding: 1px 8px; font-size: 11px; }
  .tag.ok { background: #e4f2e6; color: #2f6a3a; }
  .tag.bad { background: #fbe6e2; color: #9b3a28; }
  .tag.pending { background: #f2eee4; color: #7a7264; }
  .stem { margin: 8px 0 6px; }
  .options { margin: 6px 0 4px; padding-left: 18px; color: #55504a; }
  .qtags { display: flex; flex-wrap: wrap; gap: 5px; margin: 4px 0; }
  .qtags span { border-radius: 999px; background: #f2eee4; padding: 1px 7px; font-size: 11px; color: #7a7264; }
  .options li { margin: 2px 0; }
  /* 选项正文是渲染过的 Markdown：段落要回到行内，否则每个选项都被撑成两行 */
  .options li p { display: inline; margin: 0; }
  .options b { margin-right: 6px; }
  .ans, .ref, .comment, .summary { margin: 6px 0; }
  .ans span, .ref span, .comment span, .summary span {
    display: inline-block; min-width: 52px; margin-right: 8px; font-size: 11.5px; color: #8c8578; }
  .comment { background: #f7f3ea; border-left: 3px solid #d9c9a8; padding: 6px 10px; border-radius: 4px; }
  .summary { background: #f3f6f3; border-left: 3px solid #b9cdb9; padding: 8px 10px; border-radius: 4px; }
  .explain { margin-top: 26px; border-top: 1px solid #e5e0d5; padding-top: 18px; }
  .explain h2 { font-size: 15px; margin: 0 0 8px; }
  /* 正文是渲染过的 Markdown：段落/表格/引用/代码各有各的排法 */
  .stem > :first-child, .ans > p:first-child, .ref > p:first-child,
  .comment > p:first-child, .summary > p:first-child { margin-top: 0; }
  .stem > :last-child, .ans > p:last-child, .ref > p:last-child,
  .comment > p:last-child, .summary > p:last-child { margin-bottom: 0; }
  .stem p, .ans p, .ref p, .comment p, .summary p, .explain p { margin: 6px 0; }
  .stem table, .explain table, .comment table { border-collapse: collapse; margin: 8px 0; font-size: 13.5px; }
  .stem th, .stem td, .explain th, .explain td, .comment th, .comment td {
    border: 1px solid #e5e0d5; padding: 4px 8px; text-align: left; }
  .stem th, .explain th, .comment th { background: #f7f3ea; font-weight: 600; }
  .explain blockquote, .comment blockquote {
    margin: 8px 0; padding: 4px 12px; border-left: 3px solid #d9c9a8; color: #55504a; }
  .explain code, .stem code, .comment code {
    background: #f2eee4; border-radius: 3px; padding: 1px 4px; font-size: 12.5px; }
  .explain pre, .stem pre { background: #f2eee4; border-radius: 6px; padding: 10px 12px; overflow: auto; }
  .explain pre code { background: none; padding: 0; }
  .explain ul, .explain ol, .stem ul, .stem ol { padding-left: 20px; }
  .katex-display { margin: 10px 0; overflow-x: auto; overflow-y: hidden; }
  footer { max-width: 780px; margin: 14px auto 0; font-size: 11px; color: #9a9384; text-align: right; }
</style>
</head>
<body>
<main id="unyra-attempt-doc" data-exam-id="${esc(doc.examId)}" data-attempt-id="${esc(doc.attemptId)}">
  <h1>${esc(doc.title)}</h1>
  <div class="head">
    <span><b>${esc(t(STATUS_TEXT[doc.status]))}</b></span>
    <span>${esc(t('Started {0}', clockOf(doc.startedAt)))}</span>
    ${doc.endedAt ? `<span>${esc(t('Ended {0}', clockOf(doc.endedAt)))}</span>` : ''}
    <span>${esc(t('Score'))} <b>${doc.score}/${doc.total}</b></span>
    ${doc.matchErrors?.length ? `<span>${esc(t('Matching mistakes'))} <b>${doc.matchErrors.length}</b></span>` : ''}
    ${doc.passed !== undefined ? `<span>${esc(t(doc.passed ? 'Mastered' : 'Not yet mastered'))}</span>` : ''}
  </div>
  ${summary}
${rows}
${explain}
</main>
<footer>${esc(t('Generated by Unyra · Attempt record {0}', doc.attemptId.slice(0, 8)))}</footer>
<script id="${ATTEMPT_DOC_SCRIPT_ID}" type="application/json">${payload}</script>
</body>
</html>
`
}

/** Read the document tree back from HTML (only the JSON we embedded is recognized; returns null if absent or malformed) */
export function attemptDocFromHtml(html: string): AttemptDoc | null {
  const m = new RegExp(
    `<script[^>]*id=["']${ATTEMPT_DOC_SCRIPT_ID}["'][^>]*>([\\s\\S]*?)</script>`,
    'i',
  ).exec(html)
  if (!m) return null
  try {
    const parsed = JSON.parse(m[1]) as AttemptDoc
    if (!parsed || typeof parsed !== 'object' || !Array.isArray(parsed.questions)) return null
    return parsed
  } catch {
    return null
  }
}