/**
 * Layout helpers for question-bank cards.
 *
 * Single-choice options pick one of three layouts from their content: one row of four,
 * two rows of two, or one option per row. Multiple-choice stays one option per row. Answers
 * are matched back to option content (the bank stores content, not letters), so the card can
 * highlight the correct option(s) directly instead of printing a separate answer line.
 */
import type { QuestionBankItem } from '../../../learn/types/questionBank'
import { matchOptionContent, normalizeContentText } from '../../../learn/exam'

export type SingleChoiceLayout = 'row' | 'grid' | 'stack'

/** Rough rendered width (px) of an option's plain text at the card's 12px type size. */
export function estimateOptionTextWidth(text: string): number {
  const plain = text
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\$\$?/g, '')
    .replace(/\\[a-zA-Z]+/g, 'x')
    .replace(/[{}\^_]/g, '')
    .replace(/[*_`~]/g, '')
    .trim()
  let width = 0
  for (const ch of plain) {
    const code = ch.codePointAt(0) ?? 0
    if (code > 0x2e80) width += 12
    else if (ch === ' ') width += 3.2
    else width += 6.3
  }
  return width
}

function fitsRow(options: readonly string[], columns: number, width: number): boolean {
  const gap = 6
  // Option card chrome: horizontal padding + letter label + gap.
  const chrome = 32
  const available = (width - gap * (columns - 1)) / columns - chrome
  return Math.max(...options.map(estimateOptionTextWidth)) <= available
}

/**
 * Choose the most elegant single-choice layout for the available width. When the width is not
 * measured yet (0), assume a common masonry card width so SSR / first paint still gets a good
 * guess; ResizeObserver refines it right after mount.
 */
export function chooseSingleChoiceLayout(
  options: readonly string[],
  containerWidth: number,
): SingleChoiceLayout {
  const count = options.length
  if (count <= 1) return 'row'
  const width = containerWidth > 0 ? containerWidth : 320
  if (count <= 4 && fitsRow(options, count, width)) return 'row'
  if (count === 2) return 'stack'
  if (count >= 3 && fitsRow(options, 2, width)) return 'grid'
  return 'stack'
}

/** Grid column template for a layout (inline style keeps arbitrary counts/cols out of Tailwind scanning). */
export function singleChoiceGridColumns(
  layout: SingleChoiceLayout,
  optionCount: number,
): string | undefined {
  if (layout === 'row') return `repeat(${Math.min(Math.max(optionCount, 1), 4)}, minmax(0, 1fr))`
  if (layout === 'grid') return 'repeat(2, minmax(0, 1fr))'
  return 'minmax(0, 1fr)'
}

/**
 * Map the bank's joined answer string back to option indexes. Handles option content that
 * itself contains commas by greedily consuming whole option texts separated by punctuation.
 */
export function correctOptionIndexes(item: Pick<QuestionBankItem, 'answer' | 'options'>): Set<number> {
  const answer = normalizeContentText(item.answer)
  if (!answer || item.options.length === 0) return new Set<number>()
  const normals = item.options.map(normalizeContentText)
  const order = normals
    .map((_, index) => index)
    .filter((index) => normals[index])
    .sort((a, b) => normals[b].length - normals[a].length)
  const memo = new Map<string, number[] | null>()
  const solve = (rest: string, used: readonly number[]): number[] | null => {
    if (!rest) return []
    const key = rest + '\u0000' + used.join(',')
    if (memo.has(key)) return memo.get(key) ?? null
    for (const index of order) {
      if (used.includes(index)) continue
      const norm = normals[index]
      if (!rest.startsWith(norm)) continue
      const remainder = rest.slice(norm.length)
      if (!remainder) {
        const result = [index]
        memo.set(key, result)
        return result
      }
      const sep = remainder.match(/^\s*[,，;；、]\s*/)
      if (!sep) continue
      const tail = solve(remainder.slice(sep[0].length), [...used, index])
      if (tail) {
        const result = [index, ...tail]
        memo.set(key, result)
        return result
      }
    }
    memo.set(key, null)
    return null
  }
  return new Set(solve(answer, []) ?? [])
}

/** True/false verdict parsed from the reference answer, or null when unrecognized. */
export function trueFalseVerdict(answer: string): 'true' | 'false' | null {
  const matched = matchOptionContent(answer, 'truefalse', undefined)
  return matched === 'true' || matched === 'false' ? matched : null
}
