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
      `题目里带了 ${n} 张插图；当前模型不支持视觉输入，宿主没有做渲染自检——` +
      '如果图有问题，用户会直接告诉你。'
    )
  }
  return (
    `题目里带了 ${n} 张插图：宿主正在后台用视觉自检渲染质量（发现坏图会自动重画修复），` +
    '你不必检查图像，也不要为此重出卷。'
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
        '一份试卷里有若干道带 SVG 配图的题。下面按顺序给出每张图渲染成位图后的样子与题干。' +
        '对每一张判断两点：① 图形是否完整正常（没有截断、大面积空白、错位、乱码，坐标轴与文字可读）；' +
        '② 图的内容与题干相符。只回复 JSON，不要别的文字：' +
        '{"results":[{"i":0,"ok":true},{"i":1,"ok":false,"reason":"坏在哪"}]}，i 从 0 起，每张都必须给结论。',
    },
  ]
  for (const f of figures) {
    parts.push({ type: 'text', text: `【第 ${f.index + 1} 张】题干：${f.stem}` })
    if (f.png) parts.push(dataUrlPart(f.png))
    else parts.push({ type: 'text', text: '（这张图在浏览器里渲染不出来：源码多半不是合法 SVG，或引用了外部资源）' })
  }
  return [{ role: 'user', content: parts }]
}

/** Second hop: send back the bad images' original SVG and reasons, and have the model redraw */
function buildFixMessages(broken: Array<Figure & { reason: string }>): ChatMessage[] {
  const parts: ChatContentPart[] = [
    {
      type: 'text',
      text:
        '下面这些试卷配图渲染有问题。请重画每一张：修掉给出的坏因、保持题意不变，' +
        '输出**完整的 SVG 源码**（以 <svg 开头、</svg> 结尾，含 viewBox，不要引用外部资源）。' +
        '只回复 JSON，不要别的文字：{"fixes":[{"i":0,"svg":"<svg …</svg>"}]}，i 对应下面的编号，每张都必须重画。',
    },
  ]
  for (const f of broken) {
    parts.push({ type: 'text', text: `【第 ${f.index + 1} 张】坏因：${f.reason}\n题干：${f.stem}\n原 SVG：\n${f.svg}` })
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
        if (r.ok === false) verdicts.set(i, typeof r.reason === 'string' && r.reason ? r.reason : '质检说渲染有问题')
      }
    }
    // An image the browser cannot render: the model never saw a bitmap — count it as bad regardless of the QA verdict
    const broken: Array<Figure & { reason: string }> = figures.map((f) => ({
      ...f,
      reason: f.png ? (verdicts.get(f.index) ?? '') : '浏览器渲染失败：源码不是合法 SVG 或引用了外部资源',
    })).filter((f) => !!f.reason)

    if (!broken.length) {
      host.onToast(t('插图自检：{0} 张全部正常', figures.length))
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
      host.onToast(t('插图自检：{0} 张异常，自动修复没有成功——可以让导师在对话里修图', broken.length))
      return
    }
    host.set(replaceQuestionImages(host.getLatest(), examId, fixed))
    const repaired = Object.keys(fixed).length
    host.onToast(
      repaired === broken.length
        ? t('插图自检：{0} 张异常，已修复', broken.length)
        : t('插图自检：{0} 张异常，修复了 {1} 张', broken.length, repaired),
    )
  } catch (err) {
    host.onToast(t('插图自检没有完成：{0}', err instanceof Error ? err.message : String(err)))
  }
}
