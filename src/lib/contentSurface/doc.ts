/**
 * 文档类 surface（Markdown / TeX / Typst 渲染出来的正文）的选区读取。
 *
 * 从 note/useSelectionMenu 的 mouseup 处理里搬出来的：那段逻辑本来就是「渲染态选区 →
 * 一份可持久化的 Annotation」，与菜单怎么摆、点下去开哪个面板无关。收进 surface 层之后，
 * 分栏预览、本地文件预览与节点文档页走的是同一套坐标口径。
 */
import { annotationTargetsAtRange, occurrenceAt, selectionTerm } from '../annotation'
import { mapRangeToSource } from '../sourceMap'
import { isUnderstandableSelection } from '../../../shared/readingLimits'
import type { AnnotationAnchor } from '../../learn/types'
import { selectionSpan } from './bind'
import type { SurfaceSelection } from './types'

/** 选区文字的归一化口径：连续空白折一个空格、去掉首尾（与菜单标题、AI 提示一致） */
export function normalizeSelectionText(raw: string): string {
  return raw.replace(/\s+/g, ' ').trim()
}

/**
 * 取选段在源文里的一小段前后文（±450 字），交给「了解」当页签上下文。
 * 位置只用于摘录，不要求与渲染后的偏移完全一致。
 */
export function excerptAround(content: string, term: string, occurrence = 0, span = 450): string {
  const src = content ?? ''
  const needle = term.trim()
  if (!src || !needle) return ''
  let at = -1
  let from = 0
  for (let i = 0; i <= occurrence; i++) {
    at = src.indexOf(needle, from)
    if (at < 0) break
    from = at + 1
  }
  if (at < 0) at = src.indexOf(needle)
  if (at < 0) return src.slice(0, Math.min(span * 2, src.length))
  const start = Math.max(0, at - span)
  const end = Math.min(src.length, at + needle.length + span)
  return `${start > 0 ? '…' : ''}${src.slice(start, end)}${end < src.length ? '…' : ''}`
}

/** 当前 window 选区，且必须落在 root 里面；没选区/在别处就返回 null */
export function readWindowSelection(
  root: HTMLElement,
  event?: { clientX: number; clientY: number },
): { text: string; range: Range; caretX: number; caretY: number } | null {
  const sel = typeof window === 'undefined' ? null : window.getSelection()
  if (!sel || sel.isCollapsed || sel.rangeCount === 0) return null
  const range = sel.getRangeAt(0)
  if (!root.contains(range.commonAncestorContainer)) return null
  const text = normalizeSelectionText(sel.toString())
  if (!text) return null
  return {
    text,
    range,
    caretX: event?.clientX ?? range.getBoundingClientRect().left,
    caretY: event?.clientY ?? range.getBoundingClientRect().bottom,
  }
}

/**
 * 文档类选区 → SurfaceSelection。
 *
 * `source` 是这份正文的源文（Markdown 源码 / TeX 源码），区间先走 surface 的绑定索引，
 * 还没绑定（例如渲染器没接 surface）才退回 lib/sourceMap 的顺序匹配。
 */
export function docSelection(
  root: HTMLElement,
  range: Range,
  source: string,
  geometry: { caretX: number; caretY: number },
): SurfaceSelection | null {
  const text = normalizeSelectionText(range.toString())
  if (!text) return null
  // 词条可能取不到（整段公式/只选了图形）：菜单照旧弹出，「了解」用的是 text，
  // 只有注解类动作会在 canAnnotate 那一步被挡住——这与改造前是同一个口径。
  const term = selectionTerm(range)

  const loc = selectionSpan(root, range) ?? mapRangeToSource(root, range, source)
  const occurrence = occurrenceAt(root, term, range)
  const targets = annotationTargetsAtRange(root, range)
  const hasMark = targets.some((target) => target.mark)
  const anchor: AnnotationAnchor = loc
    ? {
        type: 'doc',
        start: loc.start,
        end: loc.end,
        quote: term,
        ...(loc.start > 0
          ? { prefix: source.slice(Math.max(0, loc.start - 24), loc.start) }
          : {}),
        ...(loc.end < source.length
          ? { suffix: source.slice(loc.end, Math.min(source.length, loc.end + 24)) }
          : {}),
      }
    : { type: 'term', term, occurrence }

  const rect = range.getBoundingClientRect()
  return {
    kind: 'doc',
    text,
    term,
    occurrence,
    concept: isUnderstandableSelection(text),
    loc,
    anchor,
    targets,
    hasMark,
    anchorTop: rect.top,
    anchorBottom: rect.bottom,
    anchorLeft: rect.left,
    caretX: geometry.caretX,
    caretY: geometry.caretY,
  }
}
