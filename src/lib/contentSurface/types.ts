/**
 * 内容渲染显示层的**数据形状**。
 *
 * 「渲染元素」和「额外信息」之间的唯一契约就这几项：
 * - `text` 是用户看到的那一段（原样的选区文字，给节点标题与 AI 看）；
 * - `term` 是按选区 DOM 重新取过的词条（跨元素选择时 text 不能当词条，见 lib/annotation）；
 * - `loc` 是它在 surface 文本里的区间（Markdown 源码 / PDF 页文字流），
 *   由 `lib/contentSurface/bind` 的区间索引算出；
 * - `anchor` 是持久化的那份位置（doc 区间 + 引文上下文，或 PDF 页码 + 页内矩形）；
 * - `targets` 是选区真正碰到的既有标注（按 id），标记 toggle 只认它。
 *
 * 文档页、分栏预览、PDF 都产出这一个形状：菜单、注解动作、定位逻辑因此不必各认一套。
 */
import type { AnnotationAnchor, AnnotationRect } from '../../learn/types'
import type { SurfaceSpan } from './bind'

export interface SurfaceTarget {
  id: string
  term: string
  occurrence: number
  mark: boolean
  hasBody: boolean
}

export interface SurfaceSelection {
  kind: 'doc' | 'pdf'
  /** 选区文字（渲染态，空白已折叠） */
  text: string
  /** 注解词条（按 DOM 重取，见 lib/annotation 的 selectionTerm） */
  term: string
  /** 词条在正文里的第几次出现（从 0 起）；新数据用 anchor 精确定位，它只做旧数据兜底 */
  occurrence: number
  /** 是否可给「了解」：非空且不超过 1000 字 */
  concept: boolean
  /** surface 文本里的区间；映射失败为 null */
  loc: SurfaceSpan | null
  /** 持久化锚点：doc 源文区间（带 quote/prefix/suffix）或 pdf 页码 + 矩形 */
  anchor: AnnotationAnchor
  targets: SurfaceTarget[]
  hasMark: boolean
  /** 选区几何（视口坐标），菜单定位用 */
  anchorTop: number
  anchorBottom: number
  anchorLeft: number
  caretX: number
  caretY: number
  /** PDF 才有：页码与页内百分比矩形 */
  pageNum?: number
  rects?: AnnotationRect[]
}
