/**
 * Shared types and basic helpers for quote blocks.
 *
 * Responsibility: data structures for source quoting (mapping rules, ranges, quote entries,
 * parse results, host interface), the default marker template constant, and small shared helpers
 * (escapeHtml, formatSectionsBadge). This file keeps zero internal dependencies (it imports no
 * other quoteBlock module) so parsing / rendering / mounting modules can share it.
 */

export const DEFAULT_MARK_TEMPLATE = '<mark class="moji-quote-mark">{{content}}</mark>'

/** Source quote fence language */
export const QUOTE_LANG = 'quote'

export interface QuoteMappingRule {
  startLine: number
  startCol: number
  endLine: number
  endCol: number
  template: string
  comment?: string
}

export interface QuoteSection {
  startLine: number
  endLine: number
  rules: QuoteMappingRule[]
}

export interface QuoteReference {
  filePath: string
  startLine: number
  endLine: number
  rules: QuoteMappingRule[]
}

/** Format the line-label badge for multi-section ranges (e.g. "L83", "L83–L85", "L83, L85, L87") */
export function formatSectionsBadge(sections: Array<{ startLine: number; endLine: number }>): string {
  if (!sections.length) return ''
  return sections
    .map((s) => (s.startLine === s.endLine ? `L${s.startLine}` : `L${s.startLine}–L${s.endLine}`))
    .join(', ')
}

export type QuoteItem =
  | { type: 'text'; text: string }
  | { type: 'ref'; ref: QuoteReference }

export interface ParsedQuoteBlock {
  items: QuoteItem[]
}

export interface QuoteBlockHost {
  /** Read a file's text (absolute path or relative to the current target project) */
  readFile: (filePath: string) => Promise<string | null> | string | null
  /** Fired when the user clicks a file path or the 'open' button */
  onOpenFile?: (filePath: string, startLine?: number, endLine?: number) => void
}

/** Escape HTML special characters */
export function escapeHtml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}
