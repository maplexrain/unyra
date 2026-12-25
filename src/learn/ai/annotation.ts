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
    throw new AiRequestError(`API Key not configured for "${activeLabel(settings)}"; please add it in Settings`)
  }

  const term = opts.term.trim()
  const context = opts.context?.trim() ?? ''
  const paragraph = isParagraphSelection(term)
  const user = paragraph
    ? `The reader selected the following passage and wants to quickly understand what it says:\n\n${term}` +
      (context && context !== term ? `\n\nIts surrounding context:\n${context}` : '') +
      '\n\nSummarize the core meaning of this passage, adding one sentence of background or conclusion if necessary.'
    : context
      ? `In the following passage, the reader selected "${term}" and wants to quickly understand what it means:\n\n${context}\n\nExplain only "${term}" itself.`
      : `Explain only the meaning of "${term}".`

  const base = paragraph
    ? 'You are a reading assistant. The user gives you a passage selected from an article; explain what it says in no more than ' +
      UNDERSTAND_PARAGRAPH_MAX_CHARS +
      ' characters: first summarize the core meaning in one or two sentences, then add necessary background, argument, or conclusion; ' +
      'do not translate sentence by sentence, and do not use headings, pleasantries, or bullet points; for math you may use inline LaTeX ($...$). ' +
      'This is shown on hover, so output the explanation directly.'
    : 'You are a dictionary-style glossary assistant. Explain what a term means in one or two sentences (no more than ' +
      UNDERSTAND_TERM_MAX_CHARS +
      ' characters) for the reader to view on hover. Output the definition directly — ' +
      'no headings, no pleasantries, no bullet points; for math you may use inline LaTeX ($...$).'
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
  if (!text2) throw new AiRequestError('The AI did not produce a gloss; please try again')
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
    throw new AiRequestError(`API Key not configured for "${activeLabel(settings)}"; please add it in Settings`)
  }
  const comma = dataUrl.indexOf(',')
  const meta = dataUrl.slice(5, comma)
  const mime = meta.startsWith('image/png') ? 'image/png' : 'image/jpeg'
  const data = dataUrl.slice(comma + 1)
  if (!data) throw new AiRequestError('The selected image is empty; please re-frame the selection')

  const { provider, model, effort } = resolveGlobal(settings)
  const text = await chatCompleteWith(provider, model, {
    messages: [
      {
        role: 'system',
        content:
          'You are a handout margin-note assistant. The user selected a region from a PDF; explain what it says in Chinese: ' +
          'if there are formulas, explain the meaning of each symbol and the conclusion; if there are terms, give a one-sentence definition first; if there are charts, explain what they convey. ' +
          'Keep it under 100 characters and output the explanation directly — do not start with filler like "this image shows".',
      },
      {
        role: 'user',
        content: [
          { type: 'text', text: 'Please explain this selected region.' },
          imagePart(mime, data),
        ],
      },
    ],
    reasoningEffort: effort === 'max' ? 'low' : effort,
    temperature: 0.4,
    purpose: 'annotate',
  })
  const answer = text.trim()
  if (!answer) throw new AiRequestError('The AI did not produce an explanation; please try again')
  return answer
}