/*
 * Visual self-check for exam illustrations: after the exam is persisted, render each SVG to a
 * bitmap and have the current model's vision ability check 'does it render properly and match
 * the question stem'; on a bad image, have the model redraw one round, then write the fix back
 * to the exam.
 *
 * Why a background task rather than part of exam.create: one sandbox execute is only 15 seconds
 * (agent/sandbox/limits), and two vision requests easily exceed it — hanging the check in
 * exam.create would stall the whole orchestration. So exam.create only reports 'self-check
 * started' in the receipt; here, after fixing, patch (replaceQuestionImages) and toast. The
 * model does not need to, and cannot, take part in this process.
 */

import { chatCompleteWith } from '../../../ai/client'
import { resolveGlobal, supportsImage } from '../../../ai/settings'
import type { ChatContentPart, ChatMessage } from '../../../ai/types'
import { sanitizeExamSvg, type ExamQuestion } from '../../../learn/exam'
import { replaceQuestionImages } from '../../../learn/v4/view'
import { t } from '../../../i18n'
import type { ExamToolHost } from './examTools'

/** Bitmap width handed to the vision model: axes and text legible, without bloating the request */
const RASTER_WIDTH = 640
/** Time limit per hop; give up at the limit, so a self-check failure does not hold up exam generation */
const STEP_TIMEOUT_MS = 90_000

interface Figure {
  /** Index in question order (the number sent to the QA model) */
  index: number
  questionId: string
  stem: string
  svg: string
  /** null = the browser could not render it — that itself is 'bad', no need to ask the model */
  png: string | null
}

type FigureQuestion = ExamQuestion & { image: string }

export const hasExamFigures = (questions: ExamQuestion[]): boolean =>
  questions.some((q) => typeof q.image === 'string' && !!q.image)

/** The sentence given to the model in the exam receipt: the self-check is done by the host; the model should not weigh in (say so honestly when the model lacks vision) */
export function figureSelfCheckNote(questions: ExamQuestion[]): string {
  const n = questions.filter((q) => typeof q.image === 'string' && !!q.image).length
  if (!n) return ''
  if (!supportsImage()) {
    return (
      `The paper includes ${n} illustrations; the current model does not support visual input, and the host did not run a render self-check —` +
      ' if the images have problems, the user will tell you directly.'
    )
  }
  return (
    `The paper includes ${n} illustrations: the host is running a background visual self-check on render quality (broken images are redrawn and fixed automatically).` +
    ' You do not need to inspect the images, and should not regenerate the paper for this.'
  )
}

/** Render SVG source to a PNG data URL; return null if it cannot be drawn (bad source, external resource referenced) */
export function svgToPngDataUrl(svg: string, width = RASTER_WIDTH): Promise<string | null> {
  return new Promise((resolve) => {
    let url: string
    try {
      url = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' }))
    } catch {
      resolve(null)
      return
    }
    const img = new Image()
    const done = (v: string | null): void => {
      URL.revokeObjectURL(url)
      resolve(v)
    }
    img.onload = () => {
      try {
        if (!img.naturalWidth) {
          done(null)
          return
        }
        const canvas = document.createElement('canvas')
        canvas.width = width
        canvas.height = Math.max(1, Math.round((width * img.naturalHeight) / img.naturalWidth))
        const ctx = canvas.getContext('2d')
        if (!ctx) {
          done(null)
          return
        }
        // White background: model images often have dark lines; a transparent background reads as a 'black block' in dark theme
        ctx.fillStyle = '#ffffff'
        ctx.fillRect(0, 0, canvas.width, canvas.height)
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height)
        done(canvas.toDataURL('image/png'))
      } catch {
        done(null)
      }
    }
    img.onerror = () => done(null)
    img.src = url
  })
}

/** Model replies often wrap prose or ``` fences — extract the first {…} block as JSON */
function extractJson(raw: string): Record<string, unknown> | null {
  const start = raw.indexOf('{')
  const end = raw.lastIndexOf('}')
  if (start < 0 || end <= start) return null
  try {
    const v: unknown = JSON.parse(raw.slice(start, end + 1))
    return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : null
  } catch {
    return null
  }
}

const dataUrlPart = (png: string): ChatContentPart => ({
  type: 'image',
  mime: 'image/png',
  // The chatCompleteWith protocol layer expects bare base64 (the data: prefix is assembled by toXxx)
  data: png.replace(/^data:image\/png;base64,/, ''),
})

/** First hop: hand all images + question stems to the QA model, which returns a JSON verdict */
function buildCheckMessages(figures: Figure[]): ChatMessage[] {
  const parts: ChatContentPart[] = [
    {
      type: 'text',
      text:
        'An exam paper has several questions with SVG illustrations. Below, in order, are each image rendered to a bitmap along with its question stem. ' +
        'For each image, judge two things: ① whether the figure is complete and normal (no truncation, large blank area, misalignment, garbled characters; axes and text are legible); ' +
        '② whether the image content matches the question stem. Reply with JSON only, no other text: ' +
        '{"results":[{"i":0,"ok":true},{"i":1,"ok":false,"reason":"what went wrong"}]}, i starts at 0, and every image must get a verdict.',
    },
  ]
  for (const f of figures) {
    parts.push({ type: 'text', text: `[Image #${f.index + 1}] Stem: ${f.stem}` })
    if (f.png) parts.push(dataUrlPart(f.png))
    else parts.push({ type: 'text', text: '(This image could not be rendered in the browser: the source is likely not valid SVG, or it references an external resource)' })
  }
  return [{ role: 'user', content: parts }]
}

/** Second hop: send back the bad images' original SVG and reasons, and have the model redraw */
function buildFixMessages(broken: Array<Figure & { reason: string }>): ChatMessage[] {
  const parts: ChatContentPart[] = [
    {
      type: 'text',
      text:
        'The following exam illustrations render with problems. Redraw each one: fix the given reason while keeping the question meaning unchanged, ' +
        'and output the complete SVG source (starting with <svg, ending with </svg>, including viewBox, no external resources referenced). ' +
        'Reply with JSON only, no other text: {"fixes":[{"i":0,"svg":"<svg …</svg>"}]}, i matches the number below, and every broken image must be redrawn.',
    },
  ]
  for (const f of broken) {
    parts.push({ type: 'text', text: `[Image #${f.index + 1}] Problem: ${f.reason}\nStem: ${f.stem}\nOriginal SVG:\n${f.svg}` })
  }
  return [{ role: 'user', content: parts }]
}

/**
 * Run the illustration self-check on a freshly generated exam (fire-and-forget; a void call in
 * exam.create). Every outcome is toasted: all passed, a few fixed, or could not be checked —
 * the user knows the image situation without scrolling the conversation.
 */
export async function selfCheckExamFigures(
  host: Pick<ExamToolHost, 'getLatest' | 'set' | 'onToast'>,
  examId: string,
  questions: ExamQuestion[],
): Promise<void> {
  const withFigures = questions.filter((q): q is FigureQuestion => typeof q.image === 'string' && !!q.image)
  if (!withFigures.length || !supportsImage()) return
  let provider: ReturnType<typeof resolveGlobal>['provider']
  let model: string
  try {
    const g = resolveGlobal()
    provider = g.provider
    model = g.model
  } catch {
    return // No provider configured: already noted in the exam receipt; stay silent here
  }

  try {
    const figures: Figure[] = await Promise.all(
      withFigures.map(async (q, index) => ({
        index,
        questionId: q.id,
        stem: q.stem.slice(0, 300),
        svg: q.image,
        png: await svgToPngDataUrl(q.image),
      })),
    )

    const raw = await chatCompleteWith(provider, model, {
      messages: buildCheckMessages(figures),
      signal: AbortSignal.timeout(STEP_TIMEOUT_MS),
      purpose: 'exam',
    })
    const results = extractJson(raw)?.results
    const verdicts = new Map<number, string>()
    if (Array.isArray(results)) {
      for (const item of results) {
        if (!item || typeof item !== 'object') continue
        const r = item as Record<string, unknown>
        const i = typeof r.i === 'number' ? r.i : Number(r.i)
        if (!Number.isInteger(i) || i < 0 || i >= figures.length) continue
        if (r.ok === false) verdicts.set(i, typeof r.reason === 'string' && r.reason ? r.reason : 'Self-check reported a render problem')
      }
    }
    // An image the browser cannot render: the model never saw a bitmap — count it as bad regardless of the QA verdict
    const broken: Array<Figure & { reason: string }> = figures.map((f) => ({
      ...f,
      reason: f.png ? (verdicts.get(f.index) ?? '') : 'Browser render failed: the source is not valid SVG or references an external resource',
    })).filter((f) => !!f.reason)

    if (!broken.length) {
      host.onToast(t('Figure self-check: all {0} render fine', figures.length))
      return
    }

    // Second hop sends only bad images: good images do not come along, saving request body and wait time
    const fixed: Record<string, string> = {}
    try {
      const fixRaw = await chatCompleteWith(provider, model, {
        messages: buildFixMessages(broken),
        signal: AbortSignal.timeout(STEP_TIMEOUT_MS),
        purpose: 'exam',
      })
      const fixes = extractJson(fixRaw)?.fixes
      if (Array.isArray(fixes)) {
        for (const item of fixes) {
          if (!item || typeof item !== 'object') continue
          const r = item as Record<string, unknown>
          const i = typeof r.i === 'number' ? r.i : Number(r.i)
          const figure = broken.find((f) => f.index === i)
          const cleaned = sanitizeExamSvg(r.svg)
          if (figure && cleaned) fixed[figure.questionId] = cleaned
        }
      }
    } catch (err) {
      // A repair-hop failure does not affect verdict presentation: follow the 'could not fix' branch with the failure reason
      console.warn('[exam-image] fix round failed', err)
    }

    if (!Object.keys(fixed).length) {
      host.onToast(t('Figure self-check: {0} broken; auto-fix failed — ask the tutor to fix them in chat', broken.length))
      return
    }
    host.set(replaceQuestionImages(host.getLatest(), examId, fixed))
    const repaired = Object.keys(fixed).length
    host.onToast(
      repaired === broken.length
        ? t('Figure self-check: {0} were broken and have been fixed', broken.length)
        : t('Figure self-check: {0} were broken; {1} fixed', broken.length, repaired),
    )
  } catch (err) {
    host.onToast(t('Figure self-check did not finish: {0}', err instanceof Error ? err.message : String(err)))
  }
}
