/**
 * 划词「了解」的统一口径：文档页、网页页签、AI 释义提示词共用这一份数字，
 * 避免三处各写一个 40/60/200 后再次走散。
 */

/** 可以点「了解」的最大选区字符数（含段落；中文一个字按 1 计） */
export const UNDERSTAND_SELECTION_MAX_CHARS = 1000

/** 名词/短术语的释义目标：一两句话 */
export const UNDERSTAND_TERM_MAX_CHARS = 60

/** 段落/长摘录的释义目标：可以放宽到一段完整解释 */
export const UNDERSTAND_PARAGRAPH_MAX_CHARS = 200

/** 这个选区是否值得给「了解」：非空且不超过上限（句读不再作为门槛） */
export function isUnderstandableSelection(text: string): boolean {
  const n = text.trim().length
  return n > 0 && n <= UNDERSTAND_SELECTION_MAX_CHARS
}

/**
 * 按「段落」而不是「名词」来解释的启发式：超过一个术语的长度，或本身带句读/换行。
 * 只影响提示词怎么写，不影响菜单是否出现。
 */
export function isParagraphSelection(text: string): boolean {
  const t = text.trim()
  return t.length > UNDERSTAND_TERM_MAX_CHARS || /[\n。！？；]/.test(t)
}
