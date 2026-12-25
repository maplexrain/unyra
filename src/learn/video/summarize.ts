/**
 * Video summary (content summary + semantic chaptering, **one action, one generation**): hand
 * one STT transcript to an **internal one-shot completion**, so it produces both 'one paragraph
 * on what this video is about' and 'a chapter table split by topic' — chapter points are pinned
 * on the player progress bar, and the summary lands in the bottom 'Summary' tab.
 *
 * Deliberately not the tutor agent (user-defined): this has no tools, no context, no multi-turn
 * — one request answers it. So this is a **very narrow internal channel**:
 * - The system prompt is a few lines only (shape convention for the output JSON object:
 *   { summary, chapters });
 * - Effort level `none` (summary needs no reasoning; saves money and wait);
 * - Input is first bucketed by ~20 seconds (a one-hour video compresses from a thousand subtitle
 *   lines to one or two hundred; the model still recognizes topic turns).
 *
 * Same approach as learn/title's dialogue naming (low-prompt one-shot completion); failures
 * are thrown to the caller for display.
 */
import { AiRequestError, chatCompleteWith } from '../../ai/client'
import { hasApiKey, loadAiSettings, resolveGlobal, activeLabel } from '../../ai/settings'
import { formatClock } from '../../video/transcript'
import type { Transcript, TranscriptSegment } from '../../video/types'
import type { VideoChapter, VideoRecap } from '../types'

/** Hard cap on transcript lines sent to the model (after bucketing): however long the lesson, it is cut here; tail information loss is acceptable */
const MAX_LINES = 600
/** Length cap on one chapter overview (truncate past it; short sentences also requested in the prompt) */
const SUMMARY_MAX_CHARS = 60
/** Hard cap on the content summary (truncate past it; prompt asks for 80~150 chars, this only catches the model going off-topic) */
const SUMMARY_TEXT_MAX_CHARS = 600
/** Chapter count cap (prompt asks for 3~12; this adds another stop against flooding) */
const MAX_CHAPTERS = 24

const RECAP_SYSTEM = [
  'You do two things with a timestamped video transcript: write a content summary, and split the content into chapters by topic.',
  '',
  'Output only one JSON object, with no other text:',
  '{"summary": "<80–150 words / characters in one coherent paragraph: what this video covers and roughly in what order>", "chapters": [{"startMs": <milliseconds where this chapter starts, taken from the first line timestamp of that chapter>, "summary": "<chapter overview of no more than 20 characters / words>"}]}',
  '',
  'Requirements: use the same language as the transcript; summary must have no bullet points or prefixes; chapters sorted by startMs ascending, 3–12 chapters, and every startMs must be one of the timestamps appearing in the transcript.',
].join('\n')

/**
 * Transcript bucketing: merge per-sentence segments into one line per ~20 seconds
 * (`[mm:ss] what was said in this span`). Timeline info stays at the line head — chapter
 * points can only land on these timestamps, and the model copies the nearest one.
 */
export function transcriptLines(segments: readonly TranscriptSegment[], bucketMs = 20_000): string[] {
  const lines: string[] = []
  let bucketStart = -1
  let buf: string[] = []
  const flush = (): void => {
    if (bucketStart >= 0 && buf.length) lines.push(`[${formatClock(bucketStart)}] ${buf.join(' ')}`)
    buf = []
  }
  for (const seg of segments) {
    if (bucketStart < 0 || seg.startMs - bucketStart >= bucketMs) {
      flush()
      bucketStart = seg.startMs
    }
    buf.push(seg.text)
  }
  flush()
  return lines.slice(0, MAX_LINES)
}

/**
 * Tidy the summary the model emits into one paragraph: strip code fences, cut Markdown heading
 * marks, trim line by line and join into one paragraph. Empty result returns an empty string
 * (the caller treats it as failure).
 */
export function cleanSummaryText(raw: string): string {
  const text = raw
    .replace(/```[a-z]*\n?/gi, '')
    .replace(/^\s*#{1,6}\s*/gm, '')
    .replace(/^\s*[-*+]\s+/gm, '')
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean)
    .join(' ')
    .replace(/\s{2,}/g, ' ')
    .trim()
  return clampChars(text, SUMMARY_TEXT_MAX_CHARS)
}

function clampChars(text: string, max: number): string {
  let out = ''
  let n = 0
  for (const ch of text) {
    if (n >= max) break
    out += ch
    n++
  }
  return out.trim()
}

/** Per-item validation of chapter entries: startMs non-negative integer, summary non-empty; sort, dedup by same point, apply cap */
function chapterItems(items: unknown[]): VideoChapter[] {
  const stamps = new Set<number>()
  const out: VideoChapter[] = []
  for (const item of items) {
    if (!item || typeof item !== 'object') continue
    const o = item as Record<string, unknown>
    const ms = typeof o.startMs === 'number' && Number.isFinite(o.startMs) ? Math.max(0, Math.round(o.startMs)) : null
    const summary = typeof o.summary === 'string' ? o.summary.replace(/\s+/g, ' ').trim().slice(0, SUMMARY_MAX_CHARS) : ''
    if (ms === null || !summary || stamps.has(ms)) continue
    stamps.add(ms)
    out.push({ startMs: ms, summary })
  }
  out.sort((a, b) => a.startMs - b.startMs)
  return out.slice(0, MAX_CHAPTERS)
}

/**
 * Tidy what the model emits into a chapter table: strip fence, grab the first JSON array,
 * validate item by item. The model occasionally misbehaves (extra words, seconds without ms);
 * this catches it instead of voiding the whole summary.
 */
export function parseChapters(raw: string): VideoChapter[] {
  const text = raw.replace(/```(?:json)?/gi, '').trim()
  const start = text.indexOf('[')
  const end = text.lastIndexOf(']')
  if (start < 0 || end <= start) return []
  try {
    const parsed = JSON.parse(text.slice(start, end + 1))
    return Array.isArray(parsed) ? chapterItems(parsed) : []
  } catch {
    return []
  }
}

/**
 * Tidy the model output into one summary: strip fence, grab the first JSON object; success only
 * when both summary and chapters are valid (**combined in one action** — either both are
 * produced, or it counts as failure).
 */
export function parseRecap(raw: string): VideoRecap | null {
  const text = raw.replace(/```(?:json)?/gi, '').trim()
  const start = text.indexOf('{')
  const end = text.lastIndexOf('}')
  if (start < 0 || end <= start) return null
  let parsed: unknown
  try {
    parsed = JSON.parse(text.slice(start, end + 1))
  } catch {
    return null
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null
  const o = parsed as Record<string, unknown>
  const summary = typeof o.summary === 'string' ? cleanSummaryText(o.summary) : ''
  const chapters = Array.isArray(o.chapters) ? chapterItems(o.chapters) : []
  if (!summary || !chapters.length) return null
  return { summary, chapters }
}

/**
 * Run one video summary (content summary + semantic chaptering, one generation). Empty
 * transcript throws directly (the call side should not have allowed it); failure is rethrown
 * verbatim for the tab to display — summary failure does not interrupt playback.
 */

const CHAPTERS_SYSTEM = [
  'You semantically segment a timestamped video transcript, splitting the content into chapters by topic.',
  '',
  'Output only one JSON array, with no other text:',
  '[{"startMs": <milliseconds where this chapter starts, taken from the first line timestamp of that chapter>, "summary": "<chapter overview of no more than 20 characters / words>"}]',
  '',
  'Requirements: use the same language as the transcript; chapters sorted by startMs ascending, 3–12 chapters, and every startMs must be one of the timestamps appearing in the transcript.',
].join('\n')

/**
 * Run one video semantic chaptering: chapter list only, no video summary generated.
 */
export async function summarizeVideoChapters(opts: {
  title: string
  transcript: Transcript
  signal?: AbortSignal
}): Promise<VideoChapter[]> {
  const lines = transcriptLines(opts.transcript.segments)
  if (!lines.length) throw new AiRequestError('This transcript is empty; there is no content to segment')
  const settings = loadAiSettings()
  if (!hasApiKey(settings)) {
    throw new AiRequestError(`No API key configured for "${activeLabel(settings)}" yet; please add it in Settings`)
  }
  const { provider, model } = resolveGlobal(settings)
  const raw = await chatCompleteWith(provider, model, {
    messages: [
      { role: 'system', content: CHAPTERS_SYSTEM },
      { role: 'user', content: `Video title: ${opts.title}\nTranscript ([mm:ss] text, about one line per 20 seconds):\n${lines.join('\n')}` },
    ],
    reasoningEffort: 'none',
    maxTokens: 2048,
    signal: opts.signal,
    purpose: 'other',
  })
  const chapters = parseChapters(raw)
  if (!chapters.length) throw new AiRequestError('AI did not produce chapters')
  return chapters
}

export async function summarizeVideoRecap(opts: {
  title: string
  transcript: Transcript
  signal?: AbortSignal
}): Promise<VideoRecap> {
  const lines = transcriptLines(opts.transcript.segments)
  if (!lines.length) throw new AiRequestError('This transcript is empty; there is no content to summarize')
  const settings = loadAiSettings()
  if (!hasApiKey(settings)) {
    throw new AiRequestError(`No API key configured for "${activeLabel(settings)}" yet; please add it in Settings`)
  }
  const { provider, model } = resolveGlobal(settings)
  const raw = await chatCompleteWith(provider, model, {
    messages: [
      { role: 'system', content: RECAP_SYSTEM },
      { role: 'user', content: `Video title: ${opts.title}\nTranscript ([mm:ss] text, about one line per 20 seconds):\n${lines.join('\n')}` },
    ],
    // Summary needs no thinking: effort pinned to none (thinking tokens share the body pool and waste wait time for nothing)
    reasoningEffort: 'none',
    // Generous output budget: one summary + 12 chapters + occasional format verbosity, 2k is ample
    maxTokens: 2048,
    // Lesson from title: do not pass temperature, avoiding one gateway 400
    signal: opts.signal,
    purpose: 'other',
  })
  const recap = parseRecap(raw)
  if (!recap) throw new AiRequestError('AI did not produce a summary with chapters')
  return recap
}
