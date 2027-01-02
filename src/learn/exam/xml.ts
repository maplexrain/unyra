/**
 * XML storage format for exam papers (`.exam.xml` / `.open.exam.xml`) and its parser / serializer.
 *
 * After the paper moved from node fields into `files/`, the surface must exist and be
 * hand-editable on its own, independent of the store. Markdown / LaTeX / SVG in JSON get
 * escaped into one long line of backslashes, so XML is used here:
 *
 * ```xml
 * <exam version="1" kind="test" level="medium" minutes="60">
 *   <question id="q1" type="single" points="5">
 *     <stem><![CDATA[Given $f(x)=x^2$, find $f'(x)$.]]></stem>
 *     <tags><tag><![CDATA[derivative]]></tag></tags>
 *     <option id="A"><![CDATA[$2x$]]></option>
 *     <option id="B"><![CDATA[$x$]]></option>
 *     <answer><![CDATA[$2x$]]></answer>
 *     <rubric><![CDATA[Power function differentiation rule.]]></rubric>
 *   </question>
 * </exam>
 * ```
 *
 * Conventions:
 * - Root tag `exam` (`unyra-exam` / `paper` also accepted for hand writing);
 * - Root attributes hold `kind` (quiz|test|exam|openbook), `level`, `minutes`;
 * - Each `<question>`'s `type` / `points` are optional; the stem is in `<stem>` (aliases
 *   `<title>` / `<text>`);
 * - Options go in `<option>` (directly under `<question>`, or wrapped in `<options>`); `id` is
 *   optional, defaulted to A/B/C…; option body goes in CDATA;
 * - Question tags go in `<tags><tag>…</tag></tags>` (direct `<tag>` or `tags="a,b"` also accepted);
 *   single / multiple `<answer>` repeats the correct option **content** (legacy letter input is
 *   converted to content on parse);
 * - One or more `<answer>` entries (multi-choice and fill-in both supported); correct / wrong
 *   entries write `true` / `false`;
 * - Explanation goes in `<rubric>` (aliases `<explanation>` / `<analysis>`);
 * - Illustration goes in `<image><![CDATA[<svg …>…</svg>]]></image>`;
 * - The parser only does XML -> `ExamPaper`; question-type normalization / option id backfill /
 *   answer matching still go to `parseQuestions`.
 */

import type { ExamAttempt, ExamKind, ExamOption, ExamQuestion, ExamQuestionType } from './types'
import type { ExamData } from '../v4/model'
import { parseQuestions, validateOpenBookQuestions } from './parse'
import { normalizeKind, normalizeLevel, resolveExamMinutes } from './view'
import { cleanTagList, normalizeExamQuestions } from './optionContent'

export const EXAM_XML_VERSION = 1
export const EXAM_XML_EXT = '.exam.xml'
/** Open-book paper is still XML; the longer suffix lets the content spec / preview pick its own entry. */
export const OPEN_EXAM_XML_EXT = '.open.exam.xml'
export const EXAM_XML_ROOT = 'exam'

/**
 * Paper surface (no attempt records). `title` is not a cached node field, but an optional paper
 * name on the XML root: the agent writes a concrete title when authoring, and canvas sync can
 * rename an 'untitled paper' from it.
 */
export type ExamPaper = Omit<ExamData, 'attempts'> & { title?: string }

export interface ExamXmlParseOk {
  ok: true
  paper: ExamPaper
  warnings: string[]
}

export interface ExamXmlParseError {
  ok: false
  error: string
  warnings: string[]
}

export type ExamXmlParseResult = ExamXmlParseOk | ExamXmlParseError

interface XmlNode {
  name: string
  attrs: Record<string, string>
  children: XmlNode[]
  /** Plain text + CDATA */
  text: string
}

function decodeXmlEntities(raw: string): string {
  return raw.replace(/&(#x[0-9a-f]+|#\d+|lt|gt|amp|quot|apos);/gi, (m, code: string) => {
    const k = code.toLowerCase()
    if (k === 'lt') return '<'
    if (k === 'gt') return '>'
    if (k === 'amp') return '&'
    if (k === 'quot') return '"'
    if (k === 'apos') return "'"
    if (k.startsWith('#x')) return String.fromCodePoint(parseInt(k.slice(2), 16) || 0)
    if (k.startsWith('#')) return String.fromCodePoint(parseInt(k.slice(1), 10) || 0)
    return m
  })
}

function parseXmlTree(text: string): { root: XmlNode | null; error?: string } {
  const stack: XmlNode[] = []
  let root: XmlNode | null = null
  let i = 0

  const pushText = (raw: string) => {
    if (!stack.length) {
      if (raw.trim()) throw new Error('Text before the root element')
      return
    }
    stack[stack.length - 1].text += decodeXmlEntities(raw)
  }

  const findTagEnd = (start: number): number => {
    let quote: string | null = null
    for (let j = start; j < text.length; j++) {
      const ch = text[j]
      if (quote) {
        if (ch === quote) quote = null
        continue
      }
      if (ch === '"' || ch === "'") quote = ch
      else if (ch === '>') return j
    }
    return -1
  }

  try {
    while (i < text.length) {
      if (text[i] !== '<') {
        const next = text.indexOf('<', i)
        const end = next < 0 ? text.length : next
        pushText(text.slice(i, end))
        i = end
        continue
      }
      if (text.startsWith('<![CDATA[', i)) {
        const end = text.indexOf(']]>', i + 9)
        if (end < 0) return { root, error: 'Unclosed CDATA' }
        if (!stack.length) return { root, error: 'CDATA before the root element' }
        stack[stack.length - 1].text += text.slice(i + 9, end)
        i = end + 3
        continue
      }
      if (text.startsWith('<!--', i)) {
        const end = text.indexOf('-->', i + 4)
        if (end < 0) return { root, error: 'Unclosed comment' }
        i = end + 3
        continue
      }
      if (text.startsWith('<?', i)) {
        const end = text.indexOf('?>', i + 2)
        if (end < 0) return { root, error: 'Unclosed processing instruction' }
        i = end + 2
        continue
      }
      if (text.startsWith('<!', i)) {
        const end = text.indexOf('>', i + 2)
        if (end < 0) return { root, error: 'Unclosed declaration' }
        i = end + 1
        continue
      }

      const tagEnd = findTagEnd(i + 1)
      if (tagEnd < 0) return { root, error: 'Unclosed tag' }
      const rawTag = text.slice(i, tagEnd + 1)
      i = tagEnd + 1

      const isClose = rawTag.startsWith('</')
      const body = rawTag.slice(isClose ? 2 : 1, -1).trim()
      const nameMatch = /^([A-Za-z_][\w:.-]*)/.exec(body)
      if (!nameMatch) return { root, error: `Unrecognized tag: ${rawTag.slice(0, 40)}` }
      const name = nameMatch[1].toLowerCase()
      const rest = body.slice(nameMatch[0].length)
      const selfClosing = /\/\s*$/.test(body)

      if (isClose) {
        if (!stack.length) return { root, error: `Stray closing tag </${name}>` }
        const open = stack.pop()!
        if (open.name !== name) {
          return { root, error: `Mismatched tag: <${open.name}> closed by </${name}>` }
        }
        continue
      }

      const attrs: Record<string, string> = {}
      const attrRe = /([A-Za-z_][\w:.-]*)\s*=\s*(?:"([^"]*)"|'([^']*)')/g
      let m: RegExpExecArray | null
      while ((m = attrRe.exec(rest))) {
        attrs[m[1]] = decodeXmlEntities(m[2] ?? m[3] ?? '')
      }

      const node: XmlNode = { name, attrs, children: [], text: '' }
      if (stack.length) stack[stack.length - 1].children.push(node)
      else if (!root) root = node
      else return { root, error: 'XML may have only one root element' }

      if (!selfClosing) stack.push(node)
    }

    if (stack.length) return { root, error: `Tag <${stack[stack.length - 1].name}> is unclosed` }
    if (!root) return { root: null, error: 'XML has no root element' }
    return { root }
  } catch (err) {
    return { root, error: err instanceof Error ? err.message : String(err) }
  }
}

function childrenNamed(parent: XmlNode, names: string[]): XmlNode[] {
  const wanted = new Set(names.map((n) => n.toLowerCase()))
  return parent.children.filter((el) => wanted.has(el.name))
}

function firstChildNamed(parent: XmlNode, names: string[]): XmlNode | null {
  return childrenNamed(parent, names)[0] ?? null
}

/**
 * Recursively find a class of child elements, but **stop drilling in once matched** (a question
 * cannot contain another question).
 *
 * Real models love adding wrapper layers like `<questions>` / `<sections>` / `<part>` between
 * `<exam>` and `<question>`; recognizing only direct children of the root would parse the whole
 * paper as 0 questions. Here wrappers are peeled in document order, still collecting only real
 * question nodes.
 */
function descendantsNamed(parent: XmlNode, names: string[]): XmlNode[] {
  const out: XmlNode[] = []
  for (const child of parent.children) {
    if (names.includes(child.name)) out.push(child)
    else out.push(...descendantsNamed(child, names))
  }
  return out
}

function attr(el: XmlNode, name: string): string {
  return (el.attrs[name] ?? el.attrs[name.toLowerCase()] ?? '').trim()
}

function childText(parent: XmlNode, names: string[]): string {
  const child = firstChildNamed(parent, names)
  return child ? child.text : ''
}

function parseNumber(raw: string): number | undefined {
  if (!raw.trim()) return undefined
  const n = Number(raw)
  return Number.isFinite(n) ? n : undefined
}

function optionsOf(question: XmlNode): ExamOption[] {
  const direct = childrenNamed(question, ['option', 'choice'])
  const grouped = childrenNamed(question, ['options', 'choices']).flatMap((group) =>
    childrenNamed(group, ['option', 'choice']),
  )
  const raw = [...direct, ...grouped]
  return raw.map((option) => ({
    id: attr(option, 'id'),
    text: option.text,
  }))
}

function answersOf(question: XmlNode): string[] {
  return childrenNamed(question, ['answer', 'answers'])
    .flatMap((answer) => {
      if (answer.name === 'answers') {
        return childrenNamed(answer, ['answer']).map((child) => child.text)
      }
      return [answer.text]
    })
    .flatMap((text) => text.split(/\r?\n/))
    .map((text) => text.trim())
    .filter(Boolean)
}

function tagsOf(question: XmlNode): string[] {
  const raw: string[] = []
  for (const group of childrenNamed(question, ['tags', 'labels'])) {
    const nested = childrenNamed(group, ['tag', 'label'])
    if (nested.length) raw.push(...nested.map((child) => child.text))
    else if (group.text.trim()) raw.push(group.text)
  }
  for (const tag of childrenNamed(question, ['tag', 'label'])) raw.push(tag.text)
  const attrTags = attr(question, 'tags')
  if (attrTags) raw.push(attrTags)
  return cleanTagList(raw)
}

function questionOf(question: XmlNode, index: number): Record<string, unknown> {
  const type = attr(question, 'type') || 'single'
  const points = parseNumber(attr(question, 'points'))
  const stem =
    childText(question, ['stem', 'title', 'text', 'body']) || question.text.trim()
  const options = optionsOf(question)
  const answers = answersOf(question)
  const tags = tagsOf(question)
  const image = childText(question, ['image', 'svg']).trim()
  const rubric = childText(question, ['rubric', 'explanation', 'analysis']).trim()
  return {
    id: attr(question, 'id') || `q${index + 1}`,
    type,
    stem,
    ...(tags.length ? { tags } : {}),
    ...(points !== undefined ? { points } : {}),
    ...(options.length ? { options } : {}),
    ...(answers.length ? { answer: answers } : {}),
    ...(image ? { image } : {}),
    ...(rubric ? { rubric } : {}),
  }
}

/** Parse one exam paper XML. Structure conversion only; question type / answer legality still go to `parseQuestions`. */
export function parseExamXml(raw: string): ExamXmlParseResult {
  const warnings: string[] = []
  const text = raw.replace(/^\uFEFF/, '').trim()
  if (!text) return { ok: false, error: 'The exam paper XML is empty', warnings }

  const parsedTree = parseXmlTree(text)
  if (!parsedTree.root) return { ok: false, error: parsedTree.error || 'Exam paper XML parse failed', warnings }
  const root = parsedTree.root
  if (!['exam', 'unyra-exam', 'paper'].includes(root.name)) {
    return { ok: false, error: `Root tag should be <exam>; received <${root.name}>`, warnings }
  }

  const rawQuestions = descendantsNamed(root, ['question', 'q']).map(questionOf)
  const parsed = rawQuestions.length
    ? parseQuestions(rawQuestions)
    : ({ ok: true, questions: [] as ExamQuestion[] } as const)
  if (!parsed.ok) return { ok: false, error: parsed.message, warnings }

  const kind = normalizeKind(attr(root, 'kind') || attr(root, 'examKind') || 'quiz')
  const level = normalizeLevel(attr(root, 'level') || 'medium')
  const minutes = parseNumber(attr(root, 'minutes')) ?? 0
  const title = attr(root, 'title').trim() || undefined
  // Old papers may have neither question tags nor content answers: normalize with the paper title as a fallback tag.
  const questions = normalizedQuestionsWithFallback(parsed.questions, title)
  if (kind === 'openbook') {
    // A freshly dropped open-book shell is a valid 0-question XML; the create/update APIs still
    // require at least one question (see validateOpenBookQuestions callers).
    const errors = validateOpenBookQuestions(questions, { allowEmpty: true })
    if (errors.length) return { ok: false, error: errors.join('; '), warnings }
  }
  const resolved = resolveExamMinutes(minutes, kind, questions.length)
  if (!resolved.ok) return { ok: false, error: resolved.message, warnings }

  return {
    ok: true,
    paper: {
      examKind: kind,
      level,
      minutes: resolved.minutes,
      questions,
      ...(title ? { title } : {}),
    },
    warnings,
  }
}

function normalizedQuestionsWithFallback(
  questions: readonly ExamQuestion[],
  title: string | undefined,
): ExamQuestion[] {
  const fallback = title?.trim() ? [title.trim()] : []
  return normalizeExamQuestions(questions, { fallbackTags: fallback })
}

function cdata(value: string): string {
  return `<![CDATA[${value.replace(/]]>/g, ']]]]><![CDATA[>')}]]>`
}

function escapeAttr(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
}

const TYPE_LABEL: Record<ExamQuestionType, string> = {
  single: 'single',
  multiple: 'multiple',
  truefalse: 'truefalse',
  fill: 'fill',
  short: 'short',
}

/** Serialize one paper surface to hand-editable XML (no attempt records; attempts live only on the node / engine side). */
export function serializeExamXml(paper: ExamPaper): string {
  const questions = normalizedQuestionsWithFallback(paper.questions, paper.title)
  const lines: string[] = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    `<exam version="${EXAM_XML_VERSION}" kind="${escapeAttr(paper.examKind)}" level="${escapeAttr(
      paper.level,
    )}" minutes="${Math.max(0, Math.round(paper.minutes))}"${
      paper.title?.trim() ? ` title="${escapeAttr(paper.title.trim())}"` : ''
    }>`,
  ]
  for (const question of questions) {
    const type = TYPE_LABEL[question.type] || 'single'
    const points = Number.isFinite(question.points) ? Math.max(0, question.points) : 1
    lines.push(
      `  <question id="${escapeAttr(question.id)}" type="${type}" points="${points}">`,
    )
    lines.push(`    <stem>${cdata(question.stem)}</stem>`)
    if (question.tags?.length) {
      const tags = question.tags.map((tag) => `<tag>${cdata(tag)}</tag>`).join('')
      lines.push(`    <tags>${tags}</tags>`)
    }
    if (question.image) lines.push(`    <image>${cdata(question.image)}</image>`)
    for (const option of question.options ?? []) {
      lines.push(`    <option id="${escapeAttr(option.id)}">${cdata(option.text)}</option>`)
    }
    for (const answer of question.answer ?? []) {
      lines.push(`    <answer>${cdata(answer)}</answer>`)
    }
    if (question.rubric) lines.push(`    <rubric>${cdata(question.rubric)}</rubric>`)
    lines.push('  </question>')
  }
  lines.push('</exam>', '')
  return lines.join('\n')
}

/** Empty paper: a paper file dragged onto the canvas starts with this one; the AI writes questions into it later. */
export function emptyExamXml(title?: string, examKind: ExamKind = 'quiz'): string {
  return serializeExamXml({
    examKind,
    level: 'medium',
    minutes: 0,
    questions: [],
    ...(title?.trim() ? { title: title.trim() } : {}),
  })
}

/** Take a serializable paper surface from the node cache / legacy data. */
export function paperOfExamData(data: ExamData): ExamPaper {
  return {
    examKind: data.examKind,
    level: data.level,
    minutes: data.minutes,
    questions: data.questions,
  }
}

/** Summaries such as question count / attempt count are all derived from `ExamData`. */
export function examCounts(data: ExamData | undefined): { questions: number; attempts: number } {
  return { questions: data?.questions.length ?? 0, attempts: data?.attempts.length ?? 0 }
}

/** Reused by migration and tests: historical attempts are kept verbatim in the data layer; XML stores only the surface. */
export function examDataWithAttempts(paper: ExamPaper, attempts: ExamAttempt[] = []): ExamData {
  return { ...paper, attempts }
}
