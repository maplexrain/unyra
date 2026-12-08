/**
 * PDF 划词留下的标注（了解 / 注解 / 标记）。
 *
 * 数据归属分两种：
 * - 文件已绑定节点：标注写进文件节点的 `data.annotations`（与浏览器页签同一套
 *   Annotation 口径），换机器 / 分享拓扑都跟着走；
 * - 还没绑定节点：先按文件路径暂存在 localStorage，等用户确认建节点时整体迁到
 *   节点上（`annotationsFromNode` / `annotationsToNode` 负责两种形状互转）。
 */
import type { Annotation, AnnotationRect, AnnotationTurn } from '../../../learn/types'
import { sanitizeFollowUpThread } from '../../../../shared/understandFollowUp'

export type PdfMarkRect = AnnotationRect

export type PdfAnnotationKind = 'understand' | 'note' | 'mark'

export interface PdfAnnotation {
  id: string
  pageNum: number
  kind: PdfAnnotationKind
  /** 选中的原文（悬停/定位时认它） */
  text: string
  /** 了解得到的释义、用户写的注解；标记为空串 */
  note: string
  /** 「了解」的追问往返（首次释义仍是 note，这里只存后续问答） */
  thread?: AnnotationTurn[]
  rects: PdfMarkRect[]
  createdAt: number
}

const KEY_PREFIX = 'moji:pdf-annotations:v1:'
/** 一份 PDF 最多留这么多条：防止反复框选把 localStorage 撑爆 */
const MAX_ITEMS = 400

const keyOf = (path: string): string => KEY_PREFIX + path.replace(/\\/g, '/')

export function loadPdfAnnotations(path: string): PdfAnnotation[] {
  if (typeof localStorage === 'undefined') return []
  try {
    const raw = localStorage.getItem(keyOf(path))
    if (!raw) return []
    const parsed: unknown = JSON.parse(raw)
    if (!Array.isArray(parsed)) return []
    return parsed
      .filter(isAnnotation)
      .slice(-MAX_ITEMS)
      .map(({ thread: rawThread, ...a }) => {
        const thread = sanitizeFollowUpThread(rawThread)
        return { ...a, ...(thread ? { thread } : {}) }
      })
  } catch {
    return []
  }
}

export function savePdfAnnotations(path: string, items: PdfAnnotation[]): void {
  if (typeof localStorage === 'undefined') return
  try {
    localStorage.setItem(keyOf(path), JSON.stringify(items.slice(-MAX_ITEMS)))
  } catch {
    // 配额满 / 隐私模式：保存失败不该打断阅读
  }
}

function isAnnotation(value: unknown): value is PdfAnnotation {
  if (!value || typeof value !== 'object') return false
  const v = value as Record<string, unknown>
  if (typeof v.id !== 'string' || typeof v.text !== 'string' || typeof v.note !== 'string') return false
  if (typeof v.pageNum !== 'number' || typeof v.createdAt !== 'number') return false
  if (v.kind !== 'understand' && v.kind !== 'note' && v.kind !== 'mark') return false
  if (!Array.isArray(v.rects)) return false
  return v.rects.every(
    (r) =>
      !!r &&
      typeof r === 'object' &&
      typeof (r as PdfMarkRect).left === 'number' &&
      typeof (r as PdfMarkRect).top === 'number' &&
      typeof (r as PdfMarkRect).width === 'number' &&
      typeof (r as PdfMarkRect).height === 'number',
  )
}

export function newPdfAnnotationId(): string {
  return `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
}

/** 节点上的 Annotation → PDF 页面标注（坏条目直接跳过，不让一条脏数据打断阅读） */
export function annotationsFromNode(items: Annotation[] | undefined): PdfAnnotation[] {
  if (!items?.length) return []
  const out: PdfAnnotation[] = []
  for (const [idx, a] of items.entries()) {
    if (!a || typeof a.term !== 'string' || !Array.isArray(a.rects) || !a.rects.length) continue
    const pageNum = a.pageNum
    if (typeof pageNum !== 'number' || !Number.isFinite(pageNum) || pageNum < 1) continue
    const rects = a.rects.filter(
      (r) =>
        typeof r?.left === 'number' &&
        typeof r?.top === 'number' &&
        typeof r?.width === 'number' &&
        typeof r?.height === 'number',
    )
    if (!rects.length) continue
    // 标记与「有正文的注解」在节点上是同一种形状：kind:'note' + 空 body = 标记
    const kind: PdfAnnotationKind =
      a.kind === 'understand' ? 'understand' : (a.body ?? '').trim() ? 'note' : 'mark'
    const thread = sanitizeFollowUpThread(a.thread)
    out.push({
      // 没 id 的旧数据用「页码 + 位置」生成确定 id：每次读节点都得到同一份，
      // 否则打开文件节点就会被当成「标注变了」而立刻回写一次 store。
      id: a.id || `pdf-${pageNum}-${idx}`,
      pageNum,
      kind,
      text: a.term,
      note: a.body ?? '',
      ...(thread ? { thread } : {}),
      rects,
      createdAt: a.createdAt ?? 1,
    })
  }
  return out.slice(-MAX_ITEMS)
}

/** PDF 页面标注 → 节点 Annotation：保留 id / 页码 / 矩形，统计 tip 与悬停共用同一份 */
export function annotationsToNode(items: PdfAnnotation[]): Annotation[] {
  return items.slice(-MAX_ITEMS).map((a) => ({
    id: a.id,
    term: a.text,
    body: a.note,
    kind: a.kind === 'understand' ? 'understand' : 'note',
    ...(a.thread?.length ? { thread: a.thread } : {}),
    pageNum: a.pageNum,
    rects: a.rects,
    createdAt: a.createdAt,
  }))
}
