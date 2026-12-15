/**
 * Shared state for LaTeX rendering: one instance per document, created once from start to finish.
 *
 * It is a separate module to break the circular dependency: block parsing calls inline conversion,
 * inline conversion writes to the footnote table, and tables call inline again — if the type
 * definitions rode along with one side, the modules would import each other in a cycle. Only types
 * and a factory live here; everyone can reference it, and nothing references back.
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
  /** `\label` key → number (section / formula / figure) */
  labels: Map<string, string>
  /** `\bibitem` key → sequence number, shown as [1] by `\cite` */
  bibKeys: Map<string, number>
  headings: HeadingRecord[]
  footnotes: string[]
  inlineMath: string[]
  displayMath: string[]
  codeBlocks: string[]
  inlineCodes: string[]
  /** Counters for part..subparagraph; indices align with HEADING_NAMES in blocks */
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
