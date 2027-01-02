/** This file owns: fault-tolerant parsing of exam input — normalize the various ways the model writes question type / options / answers into ExamQuestion (the two parsing principles are in the long comment above parseQuestions at the end of this file). */

import type { ExamOption, ExamQuestion, ExamQuestionType } from './types'
import { sanitizeExamSvg } from './svg'
import { cleanTagList, matchOptionContent, normalizeContentText } from './optionContent'

/* ---------- Exam input: recognize what can be recognized, and say clearly what it cannot ---------- */

/** Parse result: on failure the message goes straight back to the model, so it must be 'where to change and to what', not a one-line conclusion */
export type QuestionsParse = { ok: true; questions: ExamQuestion[] } | { ok: false; message: string }

/**
 * Canonical form. Tool docs, exam instruction, and error messages share this one
 * sentence — one place to change.
 *
 * Why it must be somewhere the model can see: the sandbox has no
 * JSON-Schema-level validation (see agent/tools opening); in a real run the model has
 * no schema to lean on and can only guess — it guessed 55 times, 19 question-type
 * names, 8 option forms, each time getting only the same 'question format invalid',
 * and finally handed in a blank paper (incident and regression cases see the 'exam
 * input' section of scripts/agent-ops.test.ts).
 */
export const EXAM_SHAPE_HINT =
  '{ title:"Exam title", kind:"quiz"|"test"|"exam"|"openbook", level:"easy"|"medium"|"hard"|"extreme", ' +
  'questions:[{ type:"single"|"multiple"|"truefalse"|"fill"|"short", stem:"question stem", tags:["topic","knowledge point"], ' +
  'image:"<svg>…</svg>", options:[{ id:"A", text:"option text" }, { id:"B", text:"…" }], answer:["option text"], rubric:"analysis", points:2 }] }' +
  ' — every question should include 1–4 short topic tags in tags; ' +
  'for single / multiple, answer lists the correct option text verbatim (an option letter is accepted on input and converted to its text; the stored answer is always option content); ' +
  'true/false questions do not need options (fixed as True / False); answer is ["true"] or ["false"]; ' +
  'for fill / short, put the reference answer in answer (options optional); ' +
  'an open-book paper (kind:"openbook") accepts only fill questions, each stem contains exactly one ____ blank, ' +
  'and every answer is a verbatim contiguous snippet from the source material ' +
  'always write math in stem / options as LaTeX (inline $…$, display $$…$$), not Unicode scripts or plain-text approximations; ' +
  'for questions needing a figure, provide image: the value must be complete SVG source (starting with <svg, ending with </svg>, including viewBox); ' +
  'do not use canvas (cannot be saved) or image links.'

/** The one blank marker an open-book question uses in its stem. */
export const OPEN_BOOK_BLANK = '____'
const OPEN_BOOK_BLANK_RE = /_{3,}/g

/**
 * Open-book papers have a stricter contract than ordinary fill questions: every question is a
 * single blank, and the answer must be a literal snippet that exists in the material (otherwise
 * the renderer has nothing to highlight and the learner cannot answer by picking text).
 *
 * This validates only what can be checked without reading the source files; the exact
 * "answer exists in the material" check belongs to generation-time source reading.
 */
export function validateOpenBookQuestions(
  questions: ExamQuestion[],
  opts: { allowEmpty?: boolean } = {},
): string[] {
  const errors: string[] = []
  if (!questions.length && !opts.allowEmpty) errors.push('An open-book paper needs at least 1 question')
  questions.forEach((q, i) => {
    const no = i + 1
    if (q.type !== 'fill') {
      errors.push(`Question ${no} is ${q.type}; open-book papers may only use fill questions (type:"fill")`)
    }
    const blanks = q.stem.match(OPEN_BOOK_BLANK_RE)?.length ?? 0
    if (blanks !== 1) {
      errors.push(`Question ${no} stem has ${blanks} blank(s); each question must have exactly one ${OPEN_BOOK_BLANK} blank`)
    }
    if (!q.answer?.length) {
      errors.push(`Question ${no} has no reference answer: open-book papers must provide an answer taken verbatim from the material`)
      return
    }
    for (const answer of q.answer) {
      const text = answer.trim()
      if (text.length < 2) {
        errors.push(`Question ${no} answer "${text}" is too short: at least 2 characters so it does not match everywhere in the material`)
      }
      if (/[\n\r]/.test(text)) {
        errors.push(`Question ${no} answer contains a line break: pick one continuous passage from the material, not across paragraphs`)
      }
      if (/[$*`]|\\[a-zA-Z]+/.test(text)) {
        errors.push(`Question ${no} answer "${text}" contains Markdown / LaTeX markup: use the plain original text shown in the material`)
      }
      if (q.stem.includes(text)) {
        errors.push(`Question ${no} stem already gives the answer "${text}": remove the answer from the stem, leaving only the ${OPEN_BOOK_BLANK} blank`)
      }
      if (text.includes(OPEN_BOOK_BLANK)) {
        errors.push(`Question ${no} answer contains the blank marker: the answer must be the original text actually in the material, not ${OPEN_BOOK_BLANK}`)
      }
    }
  })
  return errors
}

const TYPE_LIST = 'single / multiple / truefalse / fill / short'

/** Question-type synonyms: the model sees no schema and writes 'English common sense + literal Chinese'; accept when the intent is unambiguous */
const TYPE_ALIASES: Record<string, ExamQuestionType> = {
  single: 'single',
  singlechoice: 'single',
  onechoice: 'single',
  choice: 'single',
  radio: 'single',
  '单选': 'single',
  '单选题': 'single',
  '单项选择题': 'single',
  multiple: 'multiple',
  multiplechoice: 'multiple',
  multichoice: 'multiple',
  multi: 'multiple',
  checkbox: 'multiple',
  '多选': 'multiple',
  '多选题': 'multiple',
  '多项选择题': 'multiple',
  truefalse: 'truefalse',
  boolean: 'truefalse',
  bool: 'truefalse',
  judge: 'truefalse',
  tf: 'truefalse',
  yesno: 'truefalse',
  '判断': 'truefalse',
  '判断题': 'truefalse',
  '对错': 'truefalse',
  '是非题': 'truefalse',
  fill: 'fill',
  blank: 'fill',
  '填空': 'fill',
  '填空题': 'fill',
  short: 'short',
  shortanswer: 'short',
  essay: 'short',
  qa: 'short',
  '简答': 'short',
  '简答题': 'short',
  '问答': 'short',
}

/** Forms like single_choice / true-false / judge are first folded into one key before lookup */
const aliasKey = (s: string) => s.toLowerCase().replace(/[\s_\-·]/g, '')

/** The error message must echo 'what you gave' — the model cannot see its own input; only this sentence helps it locate */
function describeValue(v: unknown): string {
  if (v === undefined) return 'missing'
  if (v === null) return 'null'
  if (Array.isArray(v)) return 'array (' + v.length + ' items)'
  if (typeof v === 'string') return 'string ' + JSON.stringify(v.length > 20 ? v.slice(0, 20) + '…' : v)
  if (typeof v === 'object') return 'object'
  return typeof v + ' ' + String(v)
}

function pickString(r: Record<string, unknown>, keys: string[]): string {
  for (const k of keys) {
    const v = r[k]
    if (typeof v === 'string' && v.trim()) return v.trim()
  }
  return ''
}

/** Auto option id: A, B, C… (O27 past 26). Grading recognizes id only, so every option must have a stable id */
const optionLetter = (i: number) => (i < 26 ? String.fromCharCode(65 + i) : 'O' + (i + 1))

/**
 * Option normalization. These forms all appeared in one real run; the canonical one
 * cannot be the only accepted shape: ['label1','label2'], [{id,text}],
 * [{key,value}], [{label,text}], [{text,correct:true}], strings with an "A. "
 * prefix, and a string written as one whole paragraph. The letter in the prefix is
 * peeled off as the id — the model writes exactly that letter in the answer.
 */
function parseOptions(
  raw: unknown,
): { ok: true; options: ExamOption[]; correct: string[] } | { ok: false; message: string } {
  let items: unknown[]
  if (Array.isArray(raw)) items = raw
  else if (typeof raw === 'string') {
    items = raw
      .split('\n')
      .map((s) => s.trim())
      .filter(Boolean)
    if (items.length < 2) return { ok: false, message: 'options was written as one string paragraph; use an array with one item per option' }
  } else {
    return { ok: false, message: 'options must be an array, got ' + describeValue(raw) }
  }

  const options: ExamOption[] = []
  const correct: string[] = []
  const used = new Set<string>()
  const nextId = () => {
    let i = options.length
    while (used.has(optionLetter(i))) i++
    return optionLetter(i)
  }
  const push = (id: string, text: string) => {
    const finalId = id && !used.has(id) ? id : nextId()
    used.add(finalId)
    const cleanText = text.trim()
    options.push({ id: finalId, text: cleanText })
    return cleanText
  }

  for (const item of items) {
    if (typeof item === 'string') {
      const m = item.match(/^\s*([A-Za-z])\s*[.、)）:：]\s*(.+)$/)
      push(m ? m[1].toUpperCase() : '', m ? m[2].trim() : item.trim())
      continue
    }
    if (!item || typeof item !== 'object') {
      return { ok: false, message: 'Option item is ' + describeValue(item) + '; only strings or { id, text } objects are accepted' }
    }
    const o = item as Record<string, unknown>
    const id = pickString(o, ['id', 'key', 'letter', 'name'])
    const text = pickString(o, ['text', 'value', 'content'])
    const label = pickString(o, ['label'])
    const body = text || label
    if (!body) return { ok: false, message: 'An option has no text: write { id:"A", text:"…" } or a plain string' }
    // In {label:'A', text:'opt'} label is the id; in {label:'opt'} label is the text
    const finalId = push(text ? id || label : id, body)
    if (o.correct === true || o.isCorrect === true || o.answer === true) correct.push(finalId)
  }
  return { ok: true, options, correct }
}

/** Which option content an answer item maps to; null on mismatch (the caller gives the 'what to write' hint) */
function matchOption(token: string, type: ExamQuestionType, options: ExamOption[]): string | null {
  return matchOptionContent(token, type, options)
}

/**
 * Answer normalization. Accepts a string, string array, boolean (true/false
 * question), option original text, an option letter, and a joined "A,B,C". Choice
 * answers are always returned as option **content** (the canonical stored form).
 * **Numbers are not accepted**: 0-based or 1-based cannot be distinguished, and a
 * wrong guess grades the user outright; better to have it change to answer:["option text"].
 */
function parseAnswer(
  raw: unknown,
  type: ExamQuestionType,
  options: ExamOption[],
): { ok: true; answer: string[] } | { ok: false; message: string } {
  if (raw === undefined || raw === null || raw === '') return { ok: true, answer: [] }
  const items = Array.isArray(raw) ? raw : [raw]
  const tokens: string[] = []
  for (const item of items) {
    if (item === undefined || item === null) continue
    if (typeof item === 'boolean') {
      if (type !== 'truefalse') return { ok: false, message: 'answer is a boolean; only true/false questions can use that' }
      tokens.push(item ? 'true' : 'false')
      continue
    }
    if (typeof item === 'number') {
      return {
        ok: false,
        message:
          'answer contains number ' + item + ': cannot tell 0-based from 1-based; write the option text, e.g. answer:[' +
          JSON.stringify(options[0]?.text ?? 'option text') + ']',
      }
    }
    if (typeof item !== 'string') {
      return { ok: false, message: 'answer contains ' + describeValue(item) + '; only strings are accepted' }
    }
    if (type === 'fill' || type === 'short') {
      // Fill-in and short-answer answers are a paragraph; comma and period may be part of the answer, take the whole paragraph, do not split.
      // Short-answer is graded by the Agent, but this reference answer is kept verbatim (readExam hands it to the grading model)
      if (item.trim()) tokens.push(item.trim())
      continue
    }
    // Option content itself may contain commas (sets, coordinates…): try the whole item as one answer first.
    if (matchOption(item, type, options)) {
      // Multiple-choice letter lists like "A、B" also look like the "A、content" prefixed form. When the
      // whole item is not an exact option text/id and splitting yields several valid options, treat it as a list.
      const exact = options.some(
        (o) => normalizeContentText(o.text) === normalizeContentText(item) || normalizeContentText(o.id) === normalizeContentText(item),
      )
      const pieces = type === 'multiple' ? item.split(/[,，、;；/|]+/).map((piece) => piece.trim()).filter(Boolean) : []
      if (!exact && pieces.length > 1 && pieces.every((piece) => matchOption(piece, type, options))) {
        tokens.push(...pieces)
        continue
      }
      tokens.push(item.trim())
      continue
    }
    for (const piece of item.split(/[,，、;；/|]+/)) {
      if (piece.trim()) tokens.push(piece.trim())
    }
  }
  if (type === 'fill' || type === 'short') return { ok: true, answer: tokens }

  const answer: string[] = []
  for (const token of tokens) {
    const content = matchOption(token, type, options)
    if (!content) {
      return {
        ok: false,
        message:
          type === 'truefalse'
            ? 'answer is ' +
              JSON.stringify(token) +
              ': true/false questions only accept true / false. Do not supply options for true/false questions — ' +
              'their two options are fixed as True / False and shown that way in the UI. A complete true/false question looks like:' +
              '\n    { type: ' + JSON.stringify('truefalse') + ', stem: ' + JSON.stringify('A limit, if it exists, is unique') +
              ', answer: [' + JSON.stringify('true') + '], rubric: ' + JSON.stringify('analysis') + ', points: 1 }'
            : 'answer item ' + JSON.stringify(token) + ' matches no option. This question\'s option texts are [' +
              options.map((o) => JSON.stringify(o.text)).join(', ') + ']; write the option text verbatim, e.g. answer:[' +
              JSON.stringify(options[0]?.text ?? 'option text') + ']',
      }
    }
    if (!answer.includes(content)) answer.push(content)
  }
  return { ok: true, answer }
}

/**
 * Per-question normalization.
 * Order: question type (accept synonyms; infer from fields when omitted) -> stem
 * (accept synonyms) -> options (accept various forms) -> answer (accept id /
 * original text / boolean) -> explanation and score.
 */
function parseOneQuestion(
  raw: unknown,
  no: number,
): { ok: true; question: ExamQuestion } | { ok: false; message: string } {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return {
      ok: false,
      message: 'Not a question object (got ' + describeValue(raw) + '): each question must be { type, stem, … }',
    }
  }
  const r = raw as Record<string, unknown>

  const rawType = r.type ?? r.questionType ?? r.kind
  let type: ExamQuestionType | undefined
  const explicit = typeof rawType === 'string' && !!rawType.trim()
  if (explicit) {
    type = TYPE_ALIASES[aliasKey(rawType as string)]
    if (!type) {
      return { ok: false, message: 'type is ' + JSON.stringify(rawType) + ', not a valid question type. Available: ' + TYPE_LIST }
    }
  } else if (rawType !== undefined && rawType !== null && rawType !== '') {
    return { ok: false, message: 'type is ' + describeValue(rawType) + ', expected a string. Available: ' + TYPE_LIST }
  }

  const stem = pickString(r, ['stem', 'question', 'content', 'title', 'text', 'prompt', 'q'])
  if (!stem) return { ok: false, message: 'Missing stem: write stem (question / content / title also accepted)' }

  // Illustration (image / svg / figure all recognized): must be able to extract an <svg>…</svg>; sanitized before ingest (see ./svg).
  // Do not force-swallow what cannot be recognized — the error message goes back to the model, it fixes it in one pass (same principle as type/answer fault tolerance).
  const rawImage = r.image ?? r.svg ?? r.figure ?? r.illustration
  let image: string | undefined
  if (rawImage !== undefined && rawImage !== null && rawImage !== '') {
    const cleaned = sanitizeExamSvg(rawImage)
    if (!cleaned) {
      return {
        ok: false,
        message:
          'image has no usable <svg>…</svg>: provide complete SVG source (starting with <svg, ending with </svg>, including viewBox; ' +
          'got ' + describeValue(rawImage) + '). canvas cannot be saved — draw the same figure in SVG.',
      }
    }
    image = cleaned
  }

  const rawOptions = r.options ?? r.choices ?? r.opts
  let options: ExamOption[] | undefined
  let correct: string[] = []
  if (type === 'truefalse') {
    // A true/false question's options are the fixed two; the model need not (and must not) supply its own
    options = [
      { id: 'true', text: 'True' },
      { id: 'false', text: 'False' },
    ]
  } else if (rawOptions !== undefined && rawOptions !== null) {
    const parsed = parseOptions(rawOptions)
    if (!parsed.ok) return { ok: false, message: parsed.message }
    options = parsed.options
    correct = parsed.correct
  }

  if (!type) {
    // No type given => infer from fields: has options = single choice (multiple correct marked = multiple choice), has answer no options = fill-in, neither = short-answer
    if (options?.length) type = correct.length > 1 ? 'multiple' : 'single'
    else if (r.answer !== undefined || r.reference !== undefined) type = 'fill'
    else type = 'short'
  }
  if ((type === 'single' || type === 'multiple') && !options?.length) {
    return {
      ok: false,
      message: 'single/multiple question has no options: write options:["option text", …], or options:[{ id:"A", text:"…" }]',
    }
  }
  if ((type === 'single' || type === 'multiple') && options && options.length < 2) {
    return { ok: false, message: 'Only ' + options.length + ' option(s): single/multiple questions need at least 2' }
  }

  const rawAnswer = r.answer ?? r.answers ?? r.reference ?? r.referenceAnswer ?? r.correctAnswer
  const parsedAnswer = parseAnswer(rawAnswer, type, options ?? [])
  if (!parsedAnswer.ok) return { ok: false, message: parsedAnswer.message }
  let answer = parsedAnswer.answer
  // No answer given but options marked correct:true — intent unambiguous, accept
  if (!answer.length && correct.length) answer = correct
  // No type written but several answers: that is multiple choice, not 'single choice with multiple answers'
  if (!explicit && type === 'single' && answer.length > 1) type = 'multiple'
  // 'not given' must rank before 'gave too many', otherwise a missing answer gets the nonsense 'answer gave 0'
  if ((type === 'single' || type === 'multiple' || type === 'truefalse') && !answer.length) {
    return {
      ok: false,
      message:
        'Missing answer: single/multiple/truefalse questions must provide an answer or the system cannot grade. Provide an array of option texts (for single/multiple), e.g. answer:[' +
        JSON.stringify(options?.[0]?.text ?? 'option text') + ']',
    }
  }
  if (type === 'single' && answer.length !== 1) {
    return {
      ok: false,
      message: 'answer gave ' + answer.length + ' items (' + answer.join('/') + '): single-choice questions accept only one answer',
    }
  }
  if (type === 'truefalse' && answer.length !== 1) {
    return { ok: false, message: 'answer must give one boolean value (true or false)' }
  }

  const points = typeof r.points === 'number' && r.points > 0 ? Math.round(r.points) : 1
  const rawId = r.id ?? r.number
  const tags = cleanTagList(r.tags ?? r.tag ?? r.labels)
  const question: ExamQuestion = {
    id: rawId !== undefined && rawId !== null && String(rawId).trim() ? String(rawId).trim() : 'q' + no,
    type,
    stem,
    points,
  }
  if (tags.length) question.tags = tags
  if (options) question.options = options
  if (answer.length) question.answer = answer
  const rubric = pickString(r, ['rubric', 'analysis', 'explanation', 'explain', 'comment', 'note'])
  if (rubric) question.rubric = rubric
  if (image) question.image = image
  return { ok: true, question }
}

/** Containers questions recognizes: array, JSON.stringify'd array, {questions|items:[]}, a single question object */
function collectQuestions(raw: unknown): { ok: true; items: unknown[] } | { ok: false; message: string } {
  if (Array.isArray(raw)) {
    if (!raw.length) return { ok: false, message: 'questions is an empty array: an exam needs at least one question' }
    return { ok: true, items: raw }
  }
  if (typeof raw === 'string') {
    try {
      const parsed: unknown = JSON.parse(raw)
      if (Array.isArray(parsed)) return collectQuestions(parsed)
    } catch {
      // Not JSON: fall through to the unified error below
    }
    return { ok: false, message: 'questions is a string: it must be an array of question objects, not JSON text or a block of question text' }
  }
  if (raw && typeof raw === 'object') {
    const wrap = raw as Record<string, unknown>
    for (const k of ['questions', 'items', 'list', 'data']) {
      if (Array.isArray(wrap[k])) return collectQuestions(wrap[k])
    }
    if (['type', 'stem', 'question', 'options', 'answer'].some((k) => k in wrap)) {
      return { ok: true, items: [wrap] }
    }
    return {
      ok: false,
      message: 'questions is an object but not a question: it should be an array, e.g. questions:[{ type:"single", stem:"…" }]',
    }
  }
  return { ok: false, message: 'questions is missing or has wrong type (got ' + describeValue(raw) + ')' }
}

/**
 * Parse the questions given by the Agent.
 *
 * Why no longer a yes/no boolean: in one real run the model wrote all 10 questions
 * correctly, only the field names differed from the system (type:'judge', question
 * instead of stem, options a string array, answer:'B' joined); the system replied
 * uniformly 'question format invalid, please check and retry' — it guessed 55 times
 * and still missed, finally the whole paper failed. Collapsing twenty-some different
 * faults into one sentence gave no information at all.
 *
 * So two principles here:
 * 1. **Recognize when possible**: normalize forms with unambiguous intent, do not
 *    force the model to change (the more specific the error it gets, the fewer tokens
 *    the next turn spends);
 * 2. **Point out what cannot be recognized**: which question, which field, what was
 *    received, what it should be written as — this is the model's only basis for
 *    fixing.
 */
export function parseQuestions(raw: unknown): QuestionsParse {
  const list = collectQuestions(raw)
  if (!list.ok) return { ok: false, message: list.message + '\nCorrect form: ' + EXAM_SHAPE_HINT }
  const questions: ExamQuestion[] = []
  for (let i = 0; i < list.items.length; i++) {
    const parsed = parseOneQuestion(list.items[i], i + 1)
    if (!parsed.ok) {
      return { ok: false, message: 'Question ' + (i + 1) + ': ' + parsed.message + '\nCorrect form: ' + EXAM_SHAPE_HINT }
    }
    questions.push(parsed.question)
  }
  return { ok: true, questions }
}

/**
 * Legacy signature: return null when unrecognized.
 * Persisted data read-back (store.ts) and legacy callers still use it; it now also
 * goes through fault-tolerant parsing, and the canonical form parses identically, so
 * historical papers on disk do not deform because of this.
 */
export function normalizeQuestions(raw: unknown): ExamQuestion[] | null {
  const r = parseQuestions(raw)
  return r.ok ? r.questions : null
}
