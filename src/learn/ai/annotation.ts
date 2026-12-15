/**
 * This file owns:
 * 1. The legacy one-shot "understand" gloss (generateShortAnnotation, kept for
 *    compatibility; the new path is in ai/understand.ts);
 * 2. PDF region-selected explanation (explainImageRegion) — nouns / short terms get one or
 *    two sentences; paragraphs / long excerpts get a full paragraph.
 */
import { AiRequestError, chatCompleteWith } from '../../ai/client'
import { imagePart } from '../../ai/content'
import { activeLabel, hasApiKey, loadAiSettings, resolveGlobal } from '../../ai/settings'
import { profilePromptBlock } from '../../user/profile'
import type { UserProfile } from '../../user/types'
import {
  isParagraphSelection,
  UNDERSTAND_PARAGRAPH_MAX_CHARS,
  UNDERSTAND_TERM_MAX_CHARS,
} from '../../../shared/readingLimits'

/** Short annotation produced by "understand": nouns kept to one or two sentences, paragraphs relaxed to a full explanation */
export async function generateShortAnnotation(opts: {
  term: string
  context?: string
  /** User profile: decides the language of the gloss */
  profile?: UserProfile
  signal?: AbortSignal
}): Promise<string> {
  const settings = loadAiSettings()
  if (!hasApiKey(settings)) {
    throw new AiRequestError(`尚未配置「${activeLabel(settings)}」的 API Key，请在设置中填写`)
  }

  const term = opts.term.trim()
  const context = opts.context?.trim() ?? ''
  const paragraph = isParagraphSelection(term)
  const user = paragraph
    ? `读者选中了下面这段内容，想快速弄清它讲了什么：\n\n${term}` +
      (context && context !== term ? `\n\n它所在的上下文：\n${context}` : '') +
      '\n\n请概括这段内容的核心意思，必要时补一句背景或结论。'
    : context
      ? `在下面这段内容里，读者选中了「${term}」想快速弄清它的意思：\n\n${context}\n\n请只解释「${term}」本身。`
      : `请只解释「${term}」的意思。`

  const base = paragraph
    ? '你是一位阅读助手。用户会给你一段从文章里选中的文字，请用不超过 ' +
      UNDERSTAND_PARAGRAPH_MAX_CHARS +
      ' 字说明它讲了什么：先用一两句话概括核心意思，再补必要的背景、论证或结论；' +
      '不要逐句翻译，不要标题、客套话、分点；涉及数学时可用行内 LaTeX（$...$）。' +
      '供读者悬停查看，直接输出解释本身。'
    : '你是一位词典式释义助手。用一两句话（不超过 ' +
      UNDERSTAND_TERM_MAX_CHARS +
      ' 字）说清一个术语是什么意思，供读者悬停查看。直接输出释义本身，' +
      '不要标题、不要客套话、不要分点；涉及数学时可用行内 LaTeX（$...$）。'
  // This one still receives the profile from the caller: the gloss is a one-shot request **with no tools**, so api.userInfo.get cannot be used,
  // and its only profile need is "which language to explain in" — without it the language is guessed (the whole text suddenly turns English).
  const profile = profilePromptBlock(opts.profile)
  const { provider, model, effort } = resolveGlobal(settings)

  const text = await chatCompleteWith(provider, model, {
    messages: [
      { role: 'system', content: profile ? `${base}\n\n${profile}` : base },
      { role: 'user', content: user },
    ],
    // The gloss is short; a low thinking tier is enough; provider and model still go global
    reasoningEffort: effort === 'max' ? 'low' : effort,
    temperature: 0.4,
    signal: opts.signal,
    purpose: 'annotate',
  })
  const text2 = text.trim()
  if (!text2) throw new AiRequestError('AI 未能生成释义，请重试')
  return text2
}

/**
 * PDF region-selected explanation: send the selected page image to one lightweight model
 * request.
 *
 * Still no agent: no tools, no multi-turn; one image + one instruction in, a short
 * explanation out. dataUrl is a JPEG/PNG cropped from the PDF canvas; scaling and
 * compression are already handled by the caller.
 */
export async function explainImageRegion(dataUrl: string): Promise<string> {
  const settings = loadAiSettings()
  if (!hasApiKey(settings)) {
    throw new AiRequestError(`尚未配置「${activeLabel(settings)}」的 API Key，请在设置中填写`)
  }
  const comma = dataUrl.indexOf(',')
  const meta = dataUrl.slice(5, comma)
  const mime = meta.startsWith('image/png') ? 'image/png' : 'image/jpeg'
  const data = dataUrl.slice(comma + 1)
  if (!data) throw new AiRequestError('选取的图片为空，请重新框选')

  const { provider, model, effort } = resolveGlobal(settings)
  const text = await chatCompleteWith(provider, model, {
    messages: [
      {
        role: 'system',
        content:
          '你是一位讲义旁注助手。用户从 PDF 里框选了一块内容，请用中文解释它讲了什么：' +
          '有公式就说清每个符号的含义与结论，有术语就先给一句话定义，有图表就说明它在表达什么。' +
          '控制在一百字以内，直接输出解释，不要复述“这张图片显示了”之类的开场白。',
      },
      {
        role: 'user',
        content: [
          { type: 'text', text: '请解释这块框选内容。' },
          imagePart(mime, data),
        ],
      },
    ],
    reasoningEffort: effort === 'max' ? 'low' : effort,
    temperature: 0.4,
    purpose: 'annotate',
  })
  const answer = text.trim()
  if (!answer) throw new AiRequestError('AI 未能生成解释，请重试')
  return answer
}
