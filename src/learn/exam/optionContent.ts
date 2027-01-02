/**
 * This file owns: option-content identity helpers for exam questions.
 *
 * Choice answers are identified by option **text** (not A/B/C ids): the answer and the
 * learner's selection are stored as option contents, so reordering options never changes
 * which answer is right. Ids remain only as legacy / display labels and are resolved to
 * content whenever old data is read.
 */
import type { ExamAnswer, ExamOption, ExamQuestion, ExamQuestionType } from './types'

export function normalizeContentText(value: string): string {
  return value.trim().replace(/\s+/g, ' ').toLowerCase()
}

export function optionLetterOf(index: number): string {
  return index < 26 ? String.fromCharCode(65 + index) : 'O' + (index + 1)
}

/** Clean one tags field: accepts an array or a comma/semicolon separated string; strips leading #. */
export function cleanTagList(raw: unknown): string[] {
  const source = Array.isArray(raw) ? raw : typeof raw === 'string' ? raw.split(/[,，;；\n]/) : []
  const out: string[] = []
  for (const item of source) {
    if (typeof item !== 'string') continue
    for (const piece of item.split(/[,，;；]/)) {
      const value = piece.trim().replace(/^#+/, '').trim()
      if (value && !out.includes(value)) out.push(value)
    }
  }
  return out
}

/**
 * Resolve one answer token to the canonical option content, or null when it matches no option.
 *
 * Accepts (in order):
 * 1. the option content itself (the canonical form now persisted);
 * 2. a legacy option id (`A`);
 * 3. a prefixed form (`A. content`, `A、content`, `A: content`, `A content`) — content wins if it matches.
 * True/false questions resolve yes/no-like expressions to `true` / `false`.
 */
export function matchOptionContent(
  token: string,
  type: ExamQuestionType,
  options: readonly ExamOption[] | undefined,
): string | null {
  const trimmed = token.trim()
  if (!trimmed) return null
  if (type === 'truefalse') {
    const lower = trimmed.toLowerCase()
    if (['true', 't', 'yes', 'y', '1', '正确', '对', '是', '√'].includes(lower)) return 'true'
    if (['false', 'f', 'no', 'n', '0', 'x', '错误', '错', '否', '×'].includes(lower)) return 'false'
    return null
  }
  const list = options ?? []
  if (!list.length) return null
  const key = normalizeContentText(trimmed)
  const byText = list.find((o) => normalizeContentText(o.text) === key)
  if (byText) return byText.text.trim()
  const byId = list.find((o) => normalizeContentText(o.id) === key)
  if (byId) return byId.text.trim()
  const prefixed =
    trimmed.match(/^\s*([A-Za-z0-9]+)\s*[.)、:：）]\s*(.+)$/) ??
    trimmed.match(/^\s*([A-Za-z0-9]+)\s+(.+)$/)
  if (prefixed) {
    const rest = prefixed[2].trim()
    const byRest = list.find((o) => normalizeContentText(o.text) === normalizeContentText(rest))
    if (byRest) return byRest.text.trim()
    const byPrefix = list.find((o) => normalizeContentText(o.id) === normalizeContentText(prefixed[1]))
    if (byPrefix) return byPrefix.text.trim()
  }
  return null
}

/** Resolve a token to content; unknown tokens are kept trimmed so comparison still has a value. */
export function optionTokenToContent(token: string, q: Pick<ExamQuestion, 'type' | 'options'>): string {
  return matchOptionContent(token, q.type, q.options) ?? token.trim()
}

/** The value stored for one option: true/false keep their fixed tokens, choice options use their text. */
export function optionStoredValue(type: ExamQuestionType, option: ExamOption): string {
  return type === 'truefalse' ? option.id : option.text.trim()
}

/** Normalize stored selection tokens (old id-based attempts included) to option contents. */
export function normalizeAnswerValues(q: Pick<ExamQuestion, 'type' | 'options'>, value: readonly string[]): string[] {
  if (q.type === 'fill' || q.type === 'short') return value.slice()
  const out: string[] = []
  for (const token of value) {
    const content = optionTokenToContent(token, q)
    if (content && !out.includes(content)) out.push(content)
  }
  return out
}

export function normalizeExamAnswer(q: Pick<ExamQuestion, 'type' | 'options'>, answer: ExamAnswer): ExamAnswer {
  const value = normalizeAnswerValues(q, answer.value ?? [])
  const same = value.length === (answer.value?.length ?? 0) && value.every((v, i) => v === answer.value[i])
  return same ? answer : { ...answer, value }
}

export interface NormalizeQuestionOptions {
  /** Tags to attach when the question itself has none (old papers without tags). */
  fallbackTags?: readonly string[]
}

/** Canonicalize one question: content-based choice answers, cleaned options, tags (with optional fallback). */
export function normalizeExamQuestion(q: ExamQuestion, opts: NormalizeQuestionOptions = {}): ExamQuestion {
  const next: ExamQuestion = { ...q }
  if (q.options) {
    next.options = q.options.map((o) => ({ id: o.id, text: o.text.trim() }))
  }
  if ((q.type === 'single' || q.type === 'multiple') && next.options?.length && q.answer?.length) {
    const mapped: string[] = []
    for (const token of q.answer) {
      const content = matchOptionContent(token, q.type, next.options) ?? token.trim()
      if (content && !mapped.includes(content)) mapped.push(content)
    }
    if (mapped.length) next.answer = mapped
  } else if (q.type === 'truefalse' && q.answer?.length) {
    const mapped: string[] = []
    for (const token of q.answer) {
      const content = matchOptionContent(token, 'truefalse', undefined) ?? token.trim()
      if (content && !mapped.includes(content)) mapped.push(content)
    }
    if (mapped.length) next.answer = mapped
  }
  const tags = cleanTagList(q.tags)
  if (!tags.length && opts.fallbackTags?.length) tags.push(...cleanTagList(opts.fallbackTags))
  if (tags.length) next.tags = tags
  else delete next.tags
  return next
}

export function normalizeExamQuestions(
  questions: readonly ExamQuestion[],
  opts: NormalizeQuestionOptions = {},
): ExamQuestion[] {
  return questions.map((q) => normalizeExamQuestion(q, opts))
}
