/** This file owns: fault-tolerant parsing of exam input — normalize the various ways the model writes question type / options / answers into ExamQuestion (the two parsing principles are in the long comment above parseQuestions at the end of this file). */

import type { ExamOption, ExamQuestion, ExamQuestionType } from './types'
import { sanitizeExamSvg } from './svg'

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
  '{ title:"试卷标题", kind:"quiz"|"test"|"exam", level:"easy"|"medium"|"hard"|"extreme", ' +
  'questions:[{ type:"single"|"multiple"|"truefalse"|"fill"|"short", stem:"题干", ' +
  'image:"<svg>…</svg>", options:[{ id:"A", text:"选项文字" }, { id:"B", text:"…" }], answer:["A"], rubric:"解析", points:2 }] }' +
  '　—— 对错题不用给 options（选项固定是「正确 / 错误」），answer 写 ["true"] 或 ["false"]；' +
  '填空 / 简答把参考答案写在 answer 里，可以不给 options；' +
  'stem / options 里的数学公式一律写 LaTeX（行内 $…$、独立公式 $$…$$），不要用 Unicode 上下标或纯文本近似；' +
  '需要配图的题给 image 字段：值是**完整的 SVG 源码**（以 <svg 开头、</svg> 结尾，含 viewBox），' +
  '不要用 canvas（存不下来）或图片链接。'

const TYPE_LIST = 'single（单选）/ multiple（多选）/ truefalse（对错）/ fill（填空）/ short（简答）'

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
  if (v === undefined) return '没给'
  if (v === null) return 'null'
  if (Array.isArray(v)) return '数组（' + v.length + ' 项）'
  if (typeof v === 'string') return '字符串 ' + JSON.stringify(v.length > 20 ? v.slice(0, 20) + '…' : v)
  if (typeof v === 'object') return '对象'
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
    if (items.length < 2) return { ok: false, message: 'options 写成了整段字符串，请改成一个选项一项的数组' }
  } else {
    return { ok: false, message: 'options 应是数组，收到 ' + describeValue(raw) }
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
    options.push({ id: finalId, text })
    return finalId
  }

  for (const item of items) {
    if (typeof item === 'string') {
      const m = item.match(/^\s*([A-Za-z])\s*[.、)）:：]\s*(.+)$/)
      push(m ? m[1].toUpperCase() : '', m ? m[2].trim() : item.trim())
      continue
    }
    if (!item || typeof item !== 'object') {
      return { ok: false, message: '选项里有 ' + describeValue(item) + '，只认字符串或 { id, text } 对象' }
    }
    const o = item as Record<string, unknown>
    const id = pickString(o, ['id', 'key', 'letter', 'name'])
    const text = pickString(o, ['text', 'value', 'content'])
    const label = pickString(o, ['label'])
    const body = text || label
    if (!body) return { ok: false, message: '有个选项没有文字：要写 { id:"A", text:"…" }，或直接写字符串' }
    // In {label:'A', text:'opt'} label is the id; in {label:'opt'} label is the text
    const finalId = push(text ? id || label : id, body)
    if (o.correct === true || o.isCorrect === true || o.answer === true) correct.push(finalId)
  }
  return { ok: true, options, correct }
}

/** Which option id an answer item maps to; null on mismatch (the caller gives the 'what to write' hint) */
function matchOption(token: string, type: ExamQuestionType, options: ExamOption[]): string | null {
  const lower = token.toLowerCase()
  if (type === 'truefalse') {
    if (['true', 't', 'yes', 'y', '1', '正确', '对', '是', '√'].includes(lower)) return 'true'
    if (['false', 'f', 'no', 'n', '0', '错误', '错', '否', '×', 'x'].includes(lower)) return 'false'
    return null
  }
  const byId = options.find((o) => o.id.toLowerCase() === lower)
  if (byId) return byId.id
  // Answer written as the option original text is accepted too — easier to get right than an id, no reason not to accept
  return options.find((o) => o.text === token)?.id ?? null
}

/**
 * Answer normalization. Accepts a string, string array, boolean (true/false
 * question), option original text, and a joined "A,B,C". **Numbers are not
 * accepted**: 0-based or 1-based cannot be distinguished, and a wrong guess grades the
 * user outright; better to have it change to answer:["A"].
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
      if (type !== 'truefalse') return { ok: false, message: 'answer 是布尔值，只有对错题能这么写' }
      tokens.push(item ? 'true' : 'false')
      continue
    }
    if (typeof item === 'number') {
      return {
        ok: false,
        message:
          'answer 里有数字 ' + item + '：0 起算还是 1 起算分不清，请写选项 id，例如 answer:["' +
          (options[0]?.id ?? 'A') + '"]',
      }
    }
    if (typeof item !== 'string') {
      return { ok: false, message: 'answer 里有 ' + describeValue(item) + '，只认字符串' }
    }
    if (type === 'fill' || type === 'short') {
      // Fill-in and short-answer answers are a paragraph; comma and period may be part of the answer, take the whole paragraph, do not split.
      // Short-answer is graded by the Agent, but this reference answer is kept verbatim (readExam hands it to the grading model)
      if (item.trim()) tokens.push(item.trim())
      continue
    }
    for (const piece of item.split(/[,，、;；/|]+/)) {
      if (piece.trim()) tokens.push(piece.trim())
    }
  }
  if (type === 'fill' || type === 'short') return { ok: true, answer: tokens }

  const answer: string[] = []
  for (const token of tokens) {
    const id = matchOption(token, type, options)
    if (!id) {
      return {
        ok: false,
        message:
          type === 'truefalse'
            ? 'answer 是 ' +
              JSON.stringify(token) +
              '：对错题只认 true / false（写「正确」「错误」也认）。**对错题不用给 options**——' +
              '它的两个选项固定是「正确」「错误」，界面上照这个显示。一句完整的对错题长这样：' +
              '\n    { type: ' + JSON.stringify('truefalse') + ', stem: ' + JSON.stringify('极限存在则唯一') +
              ', answer: [' + JSON.stringify('true') + '], rubric: ' + JSON.stringify('解析') + ', points: 1 }'
            : 'answer 里的 ' + JSON.stringify(token) + ' 对不上任何选项。这道题的选项 id 是 [' +
              options.map((o) => o.id).join(', ') + ']，请写 id，例如 answer:["' +
              (options[0]?.id ?? 'A') + '"]',
      }
    }
    if (!answer.includes(id)) answer.push(id)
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
      message: '不是题目对象（收到 ' + describeValue(raw) + '）：每道题都要写成 { type, stem, … }',
    }
  }
  const r = raw as Record<string, unknown>

  const rawType = r.type ?? r.questionType ?? r.kind
  let type: ExamQuestionType | undefined
  const explicit = typeof rawType === 'string' && !!rawType.trim()
  if (explicit) {
    type = TYPE_ALIASES[aliasKey(rawType as string)]
    if (!type) {
      return { ok: false, message: 'type 是 ' + JSON.stringify(rawType) + '，不是合法题型。可用：' + TYPE_LIST }
    }
  } else if (rawType !== undefined && rawType !== null && rawType !== '') {
    return { ok: false, message: 'type 是 ' + describeValue(rawType) + '，应为字符串。可用：' + TYPE_LIST }
  }

  const stem = pickString(r, ['stem', 'question', 'content', 'title', 'text', 'prompt', 'q'])
  if (!stem) return { ok: false, message: '没有题干：要写 stem（question / content / title 也认）' }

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
          'image 里没有可用的 <svg>…</svg>：配图要给**完整的 SVG 源码**（以 <svg 开头、</svg> 结尾，含 viewBox；' +
          '收到的是 ' + describeValue(rawImage) + '）。canvas 保存不了——把同样的图用 SVG 画出来。',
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
      { id: 'true', text: '正确' },
      { id: 'false', text: '错误' },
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
      message: '是单选/多选但没有 options：要写 options:["选项文字", …]，或 options:[{ id:"A", text:"…" }]',
    }
  }
  if ((type === 'single' || type === 'multiple') && options && options.length < 2) {
    return { ok: false, message: '只有 ' + options.length + ' 个选项：单选/多选至少要 2 个' }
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
        '缺少 answer：单选/多选/对错必须给答案，否则系统判不了分。写选项 id 数组，例如 answer:["' +
        (options?.[0]?.id ?? 'A') + '"]',
    }
  }
  if (type === 'single' && answer.length !== 1) {
    return {
      ok: false,
      message: 'answer 给了 ' + answer.length + ' 个（' + answer.join('/') + '）：单选题只能有一个答案',
    }
  }
  if (type === 'truefalse' && answer.length !== 1) {
    return { ok: false, message: 'answer 要给一个真值（true 或 false，「正确」「错误」也认）' }
  }

  const points = typeof r.points === 'number' && r.points > 0 ? Math.round(r.points) : 1
  const rawId = r.id ?? r.number
  const question: ExamQuestion = {
    id: rawId !== undefined && rawId !== null && String(rawId).trim() ? String(rawId).trim() : 'q' + no,
    type,
    stem,
    points,
  }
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
    if (!raw.length) return { ok: false, message: 'questions 是空数组：一份试卷至少要有一道题' }
    return { ok: true, items: raw }
  }
  if (typeof raw === 'string') {
    try {
      const parsed: unknown = JSON.parse(raw)
      if (Array.isArray(parsed)) return collectQuestions(parsed)
    } catch {
      // Not JSON: fall through to the unified error below
    }
    return { ok: false, message: 'questions 是字符串：它必须是题目对象数组，不能是 JSON 文本或整段题目文字' }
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
      message: 'questions 是对象但不是题目：应当是数组，例如 questions:[{ type:"single", stem:"…" }]',
    }
  }
  return { ok: false, message: 'questions 缺失或类型不对（收到 ' + describeValue(raw) + '）' }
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
  if (!list.ok) return { ok: false, message: list.message + '\n正确写法：' + EXAM_SHAPE_HINT }
  const questions: ExamQuestion[] = []
  for (let i = 0; i < list.items.length; i++) {
    const parsed = parseOneQuestion(list.items[i], i + 1)
    if (!parsed.ok) {
      return { ok: false, message: '第 ' + (i + 1) + ' 题：' + parsed.message + '\n正确写法：' + EXAM_SHAPE_HINT }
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
