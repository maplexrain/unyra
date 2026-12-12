/**
 * LaTeX 渲染的**共享状态**：一份文档从头到尾只建一个。
 *
 * 单独成模块是为了打断循环依赖：块级解析要调行内转换，行内转换要往脚注表里丢东西，
 * 表格又要调行内——如果类型定义跟着某一边走，几个模块就会互相 import 成环。
 * 这里只放类型与一个工厂，谁都可以引用，谁也不反过来引用谁。
 */

export interface Meta {
  title: string
  author: string
  date: string
}

export interface HeadingRecord {
  level: number
  number: string
  titleHtml: string
  id: string
}

export interface Ctx {
  meta: Meta
  /** `\label` 键 → 编号（章节 / 公式 / 图表） */
  labels: Map<string, string>
  /** `\bibitem` 键 → 序号，供 `\cite` 显示 [1] */
  bibKeys: Map<string, number>
  headings: HeadingRecord[]
  footnotes: string[]
  inlineMath: string[]
  displayMath: string[]
  codeBlocks: string[]
  inlineCodes: string[]
  /** part..subparagraph 的计数器，下标与 blocks 里的 HEADING_NAMES 对齐 */
  counters: number[]
  theoremCounters: Map<string, number>
  hasChapter: boolean
  appendix: boolean
  eqno: number
  figures: number
  tables: number
}

export function createContext(): Ctx {
  return {
    meta: { title: '', author: '', date: '' },
    labels: new Map(),
    bibKeys: new Map(),
    headings: [],
    footnotes: [],
    inlineMath: [],
    displayMath: [],
    codeBlocks: [],
    inlineCodes: [],
    counters: [0, 0, 0, 0, 0, 0, 0],
    theoremCounters: new Map(),
    hasChapter: false,
    appendix: false,
    eqno: 0,
    figures: 0,
    tables: 0,
  }
}
