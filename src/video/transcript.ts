/**
 * Canonical-format utilities for transcript segments: validation, normalization, and common
 * operations for both consumers.
 *
 * Why normalization lives on the app side rather than in each plugin: the floor of plugin
 * quality is held up here. A plugin only needs to hand over a roughly right segment (millisecond
 * values, plain text, roughly ordered); this layer converges it into a **strictly valid**
 * Transcript (ascending, non-overlapping, integer milliseconds, empty text stripped) and
 * rejects the whole thing if it is invalid. Lenient parsing would let dirty data into the
 * cache and every later grouping suffer; strict validation plus wrapping the parts that are
 * easy to get right here cover both sides.
 */

import { t } from '../i18n'
import type { Transcript, TranscriptSegment } from './types'

/** Two segments are treated as overlapping when their gap is below this value (sub-millisecond glitches do not count) */
const OVERLAP_EPS_MS = 1

/**
 * Normalize and validate a transcript handed in by a plugin. Nearly any plugin-side format is
 * salvageable: floats/strings times, out-of-order, slight overlaps, and blank lines are
 * normalized away. Text still carrying tags/newlines counts as a plugin failure — keeping it
 * as-is would pollute downstream, so throw with a clear message (whatever the library throws is
 * what the UI shows).
 */
export function normalizeTranscript(raw: Transcript): Transcript {
  if (!raw || typeof raw !== 'object') throw new Error(t('Transcript is not a valid object'))
  if (raw.version !== 1) throw new Error(t('Unsupported transcript version: {0}', String(raw.version)))
  if (raw.origin !== 'stt' && raw.origin !== 'subtitle') throw new Error(t('Unknown transcript origin: {0}', String(raw.origin)))
  if (!Array.isArray(raw.segments)) throw new Error(t('Transcript has no segment list'))

  const segments: TranscriptSegment[] = raw.segments
    .map((s, i) => {
      if (!s || typeof s !== 'object') throw new Error(t('Segment {0} is not a valid object', String(i + 1)))
      const startMs = toMs(s.startMs)
      const endMs = toMs(s.endMs)
      if (endMs <= startMs) throw new Error(t('Segment {0} has inverted times: {1} → {2}', String(i + 1), String(s.startMs), String(s.endMs)))
      const text = typeof s.text === 'string' ? s.text : ''
      if (/[<>]|&#?\w+;|\r?\n|\r/.test(text)) {
        throw new Error(t('Segment {0} contains tags or line breaks: plugins must submit plain text', String(i + 1)))
      }
      const clean = text.trim()
      if (!clean) return null
      const seg: TranscriptSegment = { startMs, endMs, text: clean }
      if (typeof s.speaker === 'string' && s.speaker.trim()) seg.speaker = s.speaker.trim()
      return seg
    })
    .filter((s): s is TranscriptSegment => s !== null)
    .sort((a, b) => a.startMs - b.startMs)

  for (let i = 1; i < segments.length; i++) {
    if (segments[i].startMs < segments[i - 1].endMs - OVERLAP_EPS_MS) {
      throw new Error(t('Transcript segments overlap ({0} and {1}): plugin must merge or choose a primary language', String(i), String(i + 1)))
    }
  }

  const out: Transcript = { version: 1, origin: raw.origin, segments }
  if (typeof raw.language === 'string' && raw.language.trim()) out.language = raw.language.trim()
  return out
}

/** Time fields are collected as integer milliseconds: float seconds (1.23) and millisecond counts are accepted; other shapes are rejected */
function toMs(v: unknown): number {
  const n = typeof v === 'number' ? v : typeof v === 'string' && v.trim() !== '' ? Number(v) : NaN
  if (!Number.isFinite(n) || n < 0) throw new Error(t('Segment time is not a valid millisecond value: {0}', String(v)))
  return Math.round(n)
}

/** Binary-search for the segment playing at this instant: returns -1 when there is no transcript, the time is in a gap, or it is out of range */
export function segmentIndexAt(segments: TranscriptSegment[], ms: number): number {
  let lo = 0
  let hi = segments.length - 1
  while (lo <= hi) {
    const mid = (lo + hi) >> 1
    const s = segments[mid]
    if (ms < s.startMs) hi = mid - 1
    else if (ms >= s.endMs) lo = mid + 1
    else return mid
  }
  return -1
}

/** Milliseconds → `mm:ss` (carries to `h:mm:ss` past an hour): this is the only time-code format used by the panel, by default */
export function formatClock(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000))
  const s = total % 60
  const m = Math.floor(total / 60) % 60
  const h = Math.floor(total / 3600)
  const two = (n: number): string => String(n).padStart(2, '0')
  return h > 0 ? `${h}:${two(m)}:${two(s)}` : `${two(m)}:${two(s)}`
}
