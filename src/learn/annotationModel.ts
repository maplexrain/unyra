/**
 * 标注的模型层：身份、锚点推断与稳定 key。
 *
 * 这里是全仓库唯一允许「把旧 Annotation 推断成新 anchor」的地方。
 * 业务代码不要再自己写 `a.term === term` 找标注；先取 id/anchor，再按 id 操作。
 */
import type { Annotation, AnnotationAnchor, AnnotationRect } from './types'

export type { AnnotationAnchor } from './types'

/** 生成一条标注的稳定 id；旧数据没有 id 时用 `annotationKey` 的 legacy 兜底 */
export function newAnnotationId(): string {
  try {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
      return crypto.randomUUID()
    }
  } catch {
    // 某些受限运行环境没有 crypto.randomUUID
  }
  return `anno-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`
}

function validRect(r: AnnotationRect | undefined | null): r is AnnotationRect {
  return !!r && Number.isFinite(r.left) && Number.isFinite(r.top) && Number.isFinite(r.width) && Number.isFinite(r.height)
}

/** 旧数据的 PDF 形状：pageNum + rects 已经足以还原位置 */
function pdfAnchorOf(a: Annotation): AnnotationAnchor | null {
  if (typeof a.pageNum !== 'number' || !Number.isFinite(a.pageNum)) return null
  const rects = (a.rects ?? []).filter(validRect)
  if (!rects.length) return null
  return { type: 'pdf', pageNum: a.pageNum, rects }
}

/**
 * 取一条标注的锚点。
 *
 * 新数据直接返回 `a.anchor`；旧数据按 PDF 矩形 → occurrence → term 的顺序推断。
 * 这个函数是纯函数，不修改入参；渲染/增删改都调用它，避免各层各猜一套。
 */
export function annotationAnchorOf(a: Annotation): AnnotationAnchor {
  if (a.anchor) return a.anchor
  const pdf = pdfAnchorOf(a)
  if (pdf) return pdf
  if (a.kind === 'understand' && (a.occurrence === undefined || a.occurrence === null)) {
    // 旧「了解」条目：没有 occurrence 表示全文所有出现处
    return { type: 'term', term: a.term }
  }
  return { type: 'term', term: a.term, occurrence: a.occurrence ?? 0 }
}

/** 锚点自身的稳定 key，用于同一处位置的比较；不包含标注 id */
export function annotationAnchorKey(anchor: AnnotationAnchor): string {
  switch (anchor.type) {
    case 'doc':
    case 'web':
      return `${anchor.type}:${anchor.start}:${anchor.end}`
    case 'pdf': {
      const rects = anchor.rects
        .map((r) => `${r.left.toFixed(3)},${r.top.toFixed(3)},${r.width.toFixed(3)},${r.height.toFixed(3)}`)
        .join('|')
      return `pdf:${anchor.pageNum}:${rects}`
    }
    case 'term':
      return `term:${anchor.term}#${anchor.occurrence ?? 'all'}`
  }
}

/**
 * 一条标注的身份 key：
 * - 新数据：id；
 * - 旧数据：legacy:<term>#<occurrence|all>（没有 id 也能稳定删除/修改）。
 *
 * 注意：这个 key 只用于「找到同一条记录」，不用于判断位置是否相同；
 * 位置相同但 id 不同的两条标注仍然是两条，渲染层要分别画。
 */
export function annotationKey(a: Annotation): string {
  if (a.id) return `id:${a.id}`
  return `legacy:${annotationAnchorKey(annotationAnchorOf(a))}`
}

/** 写进 DOM/传递到浮层的身份值（不带 id: 前缀，方便和旧 span 兼容） */
export function annotationDomKey(a: Annotation): string {
  return a.id ?? annotationKey(a)
}

/** 按 id 或 legacy key 找一条标注 */
export function findAnnotationById(list: Annotation[], key: string): Annotation | undefined {
  return list.find((a) => annotationKey(a) === key || (a.id !== undefined && a.id === key))
}

/** 当前选区是否命中了这条标注的锚点（文档/网页按区间相交，PDF 由页面层自己判断） */
export function textAnchorsOverlap(
  a: AnnotationAnchor,
  b: AnnotationAnchor,
): boolean {
  if (a.type !== b.type) return false
  if (a.type === 'doc' && b.type === 'doc') {
    return a.start < b.end && b.start < a.end
  }
  if (a.type === 'web' && b.type === 'web') {
    return a.start < b.end && b.start < a.end
  }
  if (a.type === 'term' && b.type === 'term') {
    if (a.term !== b.term) return false
    return a.occurrence === undefined || b.occurrence === undefined || a.occurrence === b.occurrence
  }
  return false
}

/** 标记 = note + 空 body；旧数据 kind 缺省视为 understand，不把空 body 误当标记 */
export function isMarkAnnotation(a: Annotation): boolean {
  return a.kind === 'note' && !(a.body ?? '').trim()
}

/** 有正文的注解 */
export function isNoteAnnotation(a: Annotation): boolean {
  return a.kind === 'note' && !!(a.body ?? '').trim()
}

/** 新标注的写入形状：位置必须明确给出 anchor，不再由 store 猜 term */
export interface AnnotationInput {
  id?: string
  term: string
  body: string
  kind?: Annotation['kind']
  anchor: AnnotationAnchor
  style?: Annotation['style']
  thread?: Annotation['thread']
  createdAt?: number
}

/** 把输入落成一条可持久化的 Annotation；已有 id 时原样保留（编辑路径） */
export function createAnnotation(input: AnnotationInput): Annotation {
  return {
    id: input.id ?? newAnnotationId(),
    term: input.term.trim(),
    body: input.body,
    ...(input.kind ? { kind: input.kind } : {}),
    anchor: input.anchor,
    ...(input.anchor.type === 'term' && input.anchor.occurrence !== undefined
      ? { occurrence: input.anchor.occurrence }
      : {}),
    ...(input.style ? { style: input.style } : {}),
    ...(input.thread ? { thread: input.thread } : {}),
    createdAt: input.createdAt ?? Date.now(),
  }
}

/** 文本锚点：文档和网页共用一套区间题，只是坐标系不同 */
export function isTextAnchor(anchor: AnnotationAnchor): anchor is Extract<AnnotationAnchor, { type: 'doc' | 'web' }> {
  return anchor.type === 'doc' || anchor.type === 'web'
}

function normalizeAnchorText(text: string): string {
  return text.replace(/\s+/g, ' ').trim()
}

/**
 * 把 doc anchor 对回当前源文。
 *
 * 优先原区间；源文改过（复制粘贴、AI 重写）时，用 anchor 里记录的 quote +
 * prefix/suffix 在同一处附近重新锚定，避免「原文变了就标到第一个同名词」。
 * 只有确实找不到同一段引文才返回 null，由渲染层提示而不是硬标。
 */
export function resolveDocAnchor(
  source: string,
  anchor: Extract<AnnotationAnchor, { type: 'doc' }>,
): { start: number; end: number } | null {
  const start = Math.max(0, Math.min(source.length, Math.floor(anchor.start)))
  const end = Math.max(start, Math.min(source.length, Math.floor(anchor.end)))
  if (end > start) {
    const exact = normalizeAnchorText(source.slice(start, end))
    const quote = normalizeAnchorText(anchor.quote)
    if (!quote || exact === quote) return { start, end }
  }

  const quote = anchor.quote.trim()
  if (!quote) return null
  const prefix = normalizeAnchorText(anchor.prefix ?? '')
  const suffix = normalizeAnchorText(anchor.suffix ?? '')
  let best: { start: number; end: number; score: number } | null = null
  for (let at = source.indexOf(quote); at >= 0; at = source.indexOf(quote, at + 1)) {
    const candidateStart = at
    const candidateEnd = at + quote.length
    const before = normalizeAnchorText(source.slice(Math.max(0, candidateStart - 32), candidateStart))
    const after = normalizeAnchorText(source.slice(candidateEnd, Math.min(source.length, candidateEnd + 32)))
    let score = 0
    if (prefix && before.endsWith(prefix)) score += 4
    if (suffix && after.startsWith(suffix)) score += 4
    // 没有上下文时按「离原位置最近」挑，仍比全篇第一个匹配可靠
    score -= Math.min(2, Math.abs(candidateStart - start) / 500)
    if (!best || score > best.score) best = { start: candidateStart, end: candidateEnd, score }
  }
  if (!best) return end > start ? { start, end } : null
  // 有上下文却一处都对不上：说明不是同一段文字，宁可不标也不标错
  if ((prefix || suffix) && best.score < 0) return null
  return { start: best.start, end: best.end }
}
