/**
 * One shared definition of the selection 'understand' limits: the document page, the web tab and the
 * AI explanation prompts all use these numbers, so nobody re-invents 40/60/200 in three places and
 * lets them drift again.
 */

/** Largest selectable character count that still offers 'understand' (paragraphs included; one Chinese character counts as 1) */
export const UNDERSTAND_SELECTION_MAX_CHARS = 1000

/** Explanation target for a noun or short term: one or two sentences */
export const UNDERSTAND_TERM_MAX_CHARS = 60

/** Explanation target for a paragraph or long excerpt: may widen to a full paragraph */
export const UNDERSTAND_PARAGRAPH_MAX_CHARS = 200

/** Whether this selection deserves an 'understand' affordance: non-empty and within the cap (punctuation is no longer a gate) */
export function isUnderstandableSelection(text: string): boolean {
  const n = text.trim().length
  return n > 0 && n <= UNDERSTAND_SELECTION_MAX_CHARS
}

/**
 * Heuristic for explaining a 'paragraph' rather than a 'term': longer than one term, or carrying
 * punctuation / line breaks. It only affects prompt wording, not whether the menu appears.
 */
export function isParagraphSelection(text: string): boolean {
  const t = text.trim()
  return t.length > UNDERSTAND_TERM_MAX_CHARS || /[\n。！？；]/.test(t)
}
