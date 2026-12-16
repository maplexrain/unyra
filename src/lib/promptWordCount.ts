/**
 * Prompt word counting for prompt files and the assembled preview.
 *
 * XML/HTML tags are ignored so markup does not inflate the count. Each CJK character counts as
 * one word; runs of Latin letters / digits (with internal apostrophes or hyphens) count as one
 * word each.
 */
export function countPromptWords(text: string): number {
  if (!text) return 0
  const plain = text.replace(/<[^>]*>/g, ' ')
  const cjk = plain.match(/[\u3400-\u9fff\uf900-\ufaff]/g)?.length ?? 0
  const latin = plain.match(/[A-Za-z0-9]+(?:['’-][A-Za-z0-9]+)*/g)?.length ?? 0
  return cjk + latin
}