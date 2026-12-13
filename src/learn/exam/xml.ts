/**
 * 试卷的 XML 存储格式（`.exam.xml`）与解析 / 序列化器。
 *
 * 试卷从节点字段搬进 `files/` 之后，卷面必须能脱离 store 单独存在、单独手改。
 * JSON 里的 Markdown / LaTeX / SVG 会被转义成一整行反斜杠，所以这里用 XML：
 *
 * ```xml
 * <exam version="1" kind="test" level="medium" minutes="60">
 *   <question id="q1" type="single" points="5">
 *     <stem><![CDATA[设 $f(x)=x^2$，求 $f'(x)$。]]></stem>
 *     <option id="A"><![CDATA[$2x$]]></option>
 *     <option id="B"><![CDATA[$x$]]></option>
 *     <answer>A</answer>
 *     <rubric><![CDATA[幂函数求导法则。]]></rubric>
 *   </question>
 * </exam>
 * ```
 *
 * 约定：
 * - 根标签 `exam`（也接受 `unyra-exam` / `paper`，方便手写）；
 * - 根属性保存 `kind`（quiz|test|exam）、`level`、`minutes`；
 * - 每个 `<question>` 的 `type` / `points` 可选，题干在 `<stem>`（别名 `<title>` / `<text>`）；
 * - 选项写在 `<option>`（可直接放 `<question>` 下，也可包在 `<options>` 里），
 *   `id` 可选，缺省按 A/B/C… 补；选项正文放 CDATA；
 * - 答案写一个或多个 `<answer>`（多选、填空都支持），对错题写 `true` / `false`；
 * - 解析写 `<rubric>`（别名 `<explanation>` / `<analysis>`）；
 * - 配图写 `<image><![CDATA[<svg …>…</svg>]]></image>`；
 * - 解析器只做 XML → `ExamPaper`，题型归一化 / 选项补 id / 答案匹配仍交给 `parseQuestions`。
 */

import type { ExamAttempt, ExamOption, ExamQuestion, ExamQuestionType } from './types'
import type { ExamData } from '../v4/model'
import { parseQuestions } from './parse'
import { normalizeKind, normalizeLevel, resolveExamMinutes } from './view'

export const EXAM_XML_VERSION = 1
export const EXAM_XML_EXT = '.exam.xml'
export const EXAM_XML_ROOT = 'exam'

/**
 * 卷面（不含作答记录）。`title` 不是节点的缓存字段，而是 XML 根上的可选卷名：
 * agent 写卷时顺手写一个具体标题，画布同步时可据此给「未命名试卷」改名。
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
  /** 直接文本 + CDATA */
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
      if (raw.trim()) throw new Error('根元素之前有文本')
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
        if (end < 0) return { root, error: 'CDATA 没有闭合' }
        if (!stack.length) return { root, error: '根元素之前有 CDATA' }
        stack[stack.length - 1].text += text.slice(i + 9, end)
        i = end + 3
        continue
      }
      if (text.startsWith('<!--', i)) {
        const end = text.indexOf('-->', i + 4)
        if (end < 0) return { root, error: '注释没有闭合' }
        i = end + 3
        continue
      }
      if (text.startsWith('<?', i)) {
        const end = text.indexOf('?>', i + 2)
        if (end < 0) return { root, error: '处理指令没有闭合' }
        i = end + 2
        continue
      }
      if (text.startsWith('<!', i)) {
        const end = text.indexOf('>', i + 2)
        if (end < 0) return { root, error: '声明没有闭合' }
        i = end + 1
        continue
      }

      const tagEnd = findTagEnd(i + 1)
      if (tagEnd < 0) return { root, error: '标签没有闭合' }
      const rawTag = text.slice(i, tagEnd + 1)
      i = tagEnd + 1

      const isClose = rawTag.startsWith('</')
      const body = rawTag.slice(isClose ? 2 : 1, -1).trim()
      const nameMatch = /^([A-Za-z_][\w:.-]*)/.exec(body)
      if (!nameMatch) return { root, error: `无法识别的标签：${rawTag.slice(0, 40)}` }
      const name = nameMatch[1].toLowerCase()
      const rest = body.slice(nameMatch[0].length)
      const selfClosing = /\/\s*$/.test(body)

      if (isClose) {
        if (!stack.length) return { root, error: `多余的结束标签 </${name}>` }
        const open = stack.pop()!
        if (open.name !== name) {
          return { root, error: `标签不匹配：<${open.name}> 被 </${name}> 关闭` }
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
      else return { root, error: 'XML 只能有一个根元素' }

      if (!selfClosing) stack.push(node)
    }

    if (stack.length) return { root, error: `标签 <${stack[stack.length - 1].name}> 没有闭合` }
    if (!root) return { root: null, error: 'XML 没有根元素' }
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
 * 递归找某一类子元素，但**匹配到就不再往里钻**（题目里不会再有题目）。
 *
 * 真实模型很爱在 `<exam>` 和 `<question>` 之间加 `<questions>` / `<sections>` /
 * `<part>` 这类包装层；只认根的直接子元素会把整张卷子解析成 0 题。这里按文档顺序
 * 把包装层剥掉，仍然只收真正的题目节点。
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

function questionOf(question: XmlNode, index: number): Record<string, unknown> {
  const type = attr(question, 'type') || 'single'
  const points = parseNumber(attr(question, 'points'))
  const stem =
    childText(question, ['stem', 'title', 'text', 'body']) || question.text.trim()
  const options = optionsOf(question)
  const answers = answersOf(question)
  const image = childText(question, ['image', 'svg']).trim()
  const rubric = childText(question, ['rubric', 'explanation', 'analysis']).trim()
  return {
    id: attr(question, 'id') || `q${index + 1}`,
    type,
    stem,
    ...(points !== undefined ? { points } : {}),
    ...(options.length ? { options } : {}),
    ...(answers.length ? { answer: answers } : {}),
    ...(image ? { image } : {}),
    ...(rubric ? { rubric } : {}),
  }
}

/** 解析一份试卷 XML。只做结构转换，题型 / 答案合法性仍交给 `parseQuestions`。 */
export function parseExamXml(raw: string): ExamXmlParseResult {
  const warnings: string[] = []
  const text = raw.replace(/^\uFEFF/, '').trim()
  if (!text) return { ok: false, error: '试卷 XML 是空的', warnings }

  const parsedTree = parseXmlTree(text)
  if (!parsedTree.root) return { ok: false, error: parsedTree.error || '试卷 XML 解析失败', warnings }
  const root = parsedTree.root
  if (!['exam', 'unyra-exam', 'paper'].includes(root.name)) {
    return { ok: false, error: `根标签应为 <exam>，收到 <${root.name}>`, warnings }
  }

  const questions = descendantsNamed(root, ['question', 'q']).map(questionOf)
  const parsed = questions.length
    ? parseQuestions(questions)
    : ({ ok: true, questions: [] as ExamQuestion[] } as const)
  if (!parsed.ok) return { ok: false, error: parsed.message, warnings }

  const kind = normalizeKind(attr(root, 'kind') || attr(root, 'examKind') || 'quiz')
  const level = normalizeLevel(attr(root, 'level') || 'medium')
  const minutes = parseNumber(attr(root, 'minutes')) ?? 0
  const title = attr(root, 'title').trim() || undefined
  const resolved = resolveExamMinutes(minutes, kind, parsed.questions.length)
  if (!resolved.ok) return { ok: false, error: resolved.message, warnings }

  return {
    ok: true,
    paper: {
      examKind: kind,
      level,
      minutes: resolved.minutes,
      questions: parsed.questions,
      ...(title ? { title } : {}),
    },
    warnings,
  }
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

/** 把一份卷面序列化成可手改的 XML（不合作答记录；attempts 只存在节点 / 引擎侧）。 */
export function serializeExamXml(paper: ExamPaper): string {
  const lines: string[] = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    `<exam version="${EXAM_XML_VERSION}" kind="${escapeAttr(paper.examKind)}" level="${escapeAttr(
      paper.level,
    )}" minutes="${Math.max(0, Math.round(paper.minutes))}"${
      paper.title?.trim() ? ` title="${escapeAttr(paper.title.trim())}"` : ''
    }>`,
  ]
  for (const question of paper.questions) {
    const type = TYPE_LABEL[question.type] || 'single'
    const points = Number.isFinite(question.points) ? Math.max(0, question.points) : 1
    lines.push(
      `  <question id="${escapeAttr(question.id)}" type="${type}" points="${points}">`,
    )
    lines.push(`    <stem>${cdata(question.stem)}</stem>`)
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

/** 空卷：画布上拖出来的试卷文件先落这一份，AI 再往里写题。 */
export function emptyExamXml(title?: string): string {
  return serializeExamXml({
    examKind: 'quiz',
    level: 'medium',
    minutes: 0,
    questions: [],
    ...(title?.trim() ? { title: title.trim() } : {}),
  })
}

/** 从节点缓存 / 旧数据里取一份可序列化的卷面。 */
export function paperOfExamData(data: ExamData): ExamPaper {
  return {
    examKind: data.examKind,
    level: data.level,
    minutes: data.minutes,
    questions: data.questions,
  }
}

/** 题目条数 / 尝试条数这类摘要，统一从 `ExamData` 派生。 */
export function examCounts(data: ExamData | undefined): { questions: number; attempts: number } {
  return { questions: data?.questions.length ?? 0, attempts: data?.attempts.length ?? 0 }
}

/** 供迁移与测试复用：把历史 attempts 原样保留在数据层，XML 只存卷面。 */
export function examDataWithAttempts(paper: ExamPaper, attempts: ExamAttempt[] = []): ExamData {
  return { ...paper, attempts }
}
