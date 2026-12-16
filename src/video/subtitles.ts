/**
 * External subtitle parsing and management utilities.
 *
 * Supported formats:
 * 1. SRT (.srt): standard three-part layout (index / timestamp `00:00:00,000 --> 00:00:00,000` / text)
 * 2. WebVTT (.vtt): standard WebVTT, including cues with settings and shorthand timestamps `00:00.000`
 * 3. JSON subtitles: Bilibili-standard CC subtitles `{ body: [{ from, to, content }] }` and array format
 *
 * Tolerance handling:
 * - strip HTML tags (`<b>`, `<i>`, `<font>`, `<c>`, etc.) and special escapes;
 * - normalize millisecond timestamps automatically and sort ascending;
 * - fix inverted times and overlaps.
 */

import type { Transcript, TranscriptSegment } from './types'

/** Millisecond parsing: parse `hh:mm:ss,mmm` or `mm:ss.mmm` */
export function parseTimestamp(timeStr: string): number {
  const clean = timeStr.trim().replace(',', '.')
  const parts = clean.split(':')
  if (parts.length === 3) {
    const hours = parseFloat(parts[0]) || 0
    const minutes = parseFloat(parts[1]) || 0
    const seconds = parseFloat(parts[2]) || 0
    return Math.round((hours * 3600 + minutes * 60 + seconds) * 1000)
  }
  if (parts.length === 2) {
    const minutes = parseFloat(parts[0]) || 0
    const seconds = parseFloat(parts[1]) || 0
    return Math.round((minutes * 60 + seconds) * 1000)
  }
  const seconds = parseFloat(clean) || 0
  return Math.round(seconds * 1000)
}

/** Strip subtitle style tags and HTML entities */
export function cleanSubtitleText(raw: string): string {
  return raw
    .replace(/<[^>]+>/g, '') // Strip HTML/WebVTT tags such as <i>, <b>, <c.color>, <v Speaker>
    .replace(/\{[^}]+\}/g, '') // Strip ASS/SSA style effect directives such as {\an8\fs24}
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .trim()
}

/** Match a subtitle timeline line: `00:01:23,456 --> 00:01:25,789` */
const TIMESTAMP_LINE_RE = /((?:\d{1,2}:)?\d{1,2}:\d{2}(?:[.,]\d{1,3})?)\s*-->\s*((?:\d{1,2}:)?\d{1,2}:\d{2}(?:[.,]\d{1,3})?)/

/** Parse SRT text content */
export function parseSrt(content: string): TranscriptSegment[] {
  const normalized = content.replace(/\r\n/g, '\n').replace(/\r/g, '\n').trim()
  const blocks = normalized.split(/\n\s*\n/)
  const segments: TranscriptSegment[] = []

  for (const block of blocks) {
    const lines = block.split('\n').map((l) => l.trim()).filter(Boolean)
    if (lines.length < 2) continue

    // Find the time line containing -->
    let timeLineIdx = -1
    let match: RegExpMatchArray | null = null
    for (let i = 0; i < lines.length; i++) {
      match = lines[i].match(TIMESTAMP_LINE_RE)
      if (match) {
        timeLineIdx = i
        break
      }
    }

    if (timeLineIdx === -1 || !match) continue

    const startMs = parseTimestamp(match[1])
    let endMs = parseTimestamp(match[2])
    if (endMs <= startMs) {
      endMs = startMs + 1000
    }

    const textLines = lines.slice(timeLineIdx + 1)
    const text = cleanSubtitleText(textLines.join('\n'))
    if (!text) continue

    segments.push({ startMs, endMs, text })
  }

  return segments
}

/** Parse WebVTT text content */
export function parseVtt(content: string): TranscriptSegment[] {
  const normalized = content.replace(/\r\n/g, '\n').replace(/\r/g, '\n').trim()
  const lines = normalized.split('\n')
  const segments: TranscriptSegment[] = []

  let i = 0
  while (i < lines.length) {
    const line = lines[i].trim()

    // Skip WEBVTT header, NOTE, STYLE, REGION blocks
    if (!line || line.startsWith('WEBVTT') || line.startsWith('NOTE') || line.startsWith('STYLE') || line.startsWith('REGION')) {
      if (line.startsWith('NOTE') || line.startsWith('STYLE') || line.startsWith('REGION')) {
        // Skip the whole multi-line block until a blank line
        while (i < lines.length && lines[i].trim() !== '') i++
      }
      i++
      continue
    }

    const match = line.match(TIMESTAMP_LINE_RE)
    if (match) {
      const startMs = parseTimestamp(match[1])
      let endMs = parseTimestamp(match[2])
      if (endMs <= startMs) {
        endMs = startMs + 1000
      }

      i++
      const textLines: string[] = []
      while (i < lines.length && lines[i].trim() !== '') {
        textLines.push(lines[i].trim())
        i++
      }

      const text = cleanSubtitleText(textLines.join('\n'))
      if (text) {
        segments.push({ startMs, endMs, text })
      }
      continue
    }

    i++
  }

  return segments
}

/** Parse JSON-format subtitles (Bilibili-standard CC subtitles supported) */
export function parseJsonSubtitles(content: string): TranscriptSegment[] {
  try {
    const data = JSON.parse(content)
    const list = Array.isArray(data)
      ? data
      : Array.isArray(data?.body)
        ? data.body
        : Array.isArray(data?.segments)
          ? data.segments
          : []

    const segments: TranscriptSegment[] = []
    for (const item of list) {
      if (!item || typeof item !== 'object') continue
      let startMs = 0
      let endMs = 0
      let text = ''

      if (typeof item.from === 'number') {
        startMs = Math.round(item.from * 1000)
        endMs = typeof item.to === 'number' ? Math.round(item.to * 1000) : startMs + 1500
        text = String(item.content ?? '')
      } else if (typeof item.startMs === 'number') {
        startMs = Math.round(item.startMs)
        endMs = typeof item.endMs === 'number' ? Math.round(item.endMs) : startMs + 1500
        text = String(item.text ?? '')
      } else if (typeof item.start === 'number') {
        startMs = Math.round(item.start * 1000)
        endMs = typeof item.end === 'number' ? Math.round(item.end * 1000) : startMs + 1500
        text = String(item.text ?? item.content ?? '')
      }

      text = cleanSubtitleText(text)
      if (!text) continue
      if (endMs <= startMs) endMs = startMs + 1000

      segments.push({ startMs, endMs, text })
    }

    return segments
  } catch {
    return []
  }
}

/** Tidy and normalize external subtitles: sort, fix overlaps, filter invalid entries */
export function sanitizeSubtitleSegments(segments: TranscriptSegment[]): TranscriptSegment[] {
  if (!segments.length) return []

  // Sort ascending by time
  const sorted = [...segments].sort((a, b) => a.startMs - b.startMs)
  const result: TranscriptSegment[] = []

  for (let i = 0; i < sorted.length; i++) {
    const cur = { ...sorted[i] }
    if (!cur.text || cur.endMs <= cur.startMs) continue

    // Handle slight time overlap: if the previous entry's end time is later than the current one's start, truncate the previous end time
    if (result.length > 0) {
      const prev = result[result.length - 1]
      if (prev.endMs > cur.startMs) {
        prev.endMs = Math.max(prev.startMs + 50, cur.startMs)
      }
    }

    result.push(cur)
  }

  return result
}

/**
 * Unified subtitle parsing entry: pick the parser automatically by extension or content
 */
export function parseSubtitleFile(content: string, filename?: string): TranscriptSegment[] {
  const trimmed = content.trim()
  if (!trimmed) return []

  const lowerName = (filename ?? '').toLowerCase()

  // 1. JSON
  if (lowerName.endsWith('.json') || (trimmed.startsWith('{') && trimmed.endsWith('}')) || (trimmed.startsWith('[') && trimmed.endsWith(']'))) {
    const parsed = parseJsonSubtitles(trimmed)
    if (parsed.length) return sanitizeSubtitleSegments(parsed)
  }

  // 2. WebVTT
  if (lowerName.endsWith('.vtt') || trimmed.startsWith('WEBVTT')) {
    const parsed = parseVtt(trimmed)
    if (parsed.length) return sanitizeSubtitleSegments(parsed)
  }

  // 3. SRT
  const srtParsed = parseSrt(trimmed)
  if (srtParsed.length) return sanitizeSubtitleSegments(srtParsed)

  // 4. Fallback: try VTT
  const vttFallback = parseVtt(trimmed)
  return sanitizeSubtitleSegments(vttFallback)
}

/**
 * Build the parsed subtitle segments into a standard Transcript object
 */
export function toTranscript(segments: TranscriptSegment[], filename?: string): Transcript {
  return {
    version: 1,
    origin: 'subtitle',
    language: filename ? filename.replace(/\.[^.]+$/, '') : undefined,
    segments: sanitizeSubtitleSegments(segments),
  }
}

/**
 * Find the subtitle text at the given time (ms). Supports an offsetMs (positive delays the
 * subtitle, negative shows it early).
 */
export function findActiveSubtitle(
  segments: TranscriptSegment[],
  currentMs: number,
  offsetMs: number = 0,
): TranscriptSegment | null {
  if (!segments.length) return null
  const effectiveMs = currentMs - offsetMs
  if (effectiveMs < 0) return null

  // Binary search
  let lo = 0
  let hi = segments.length - 1
  while (lo <= hi) {
    const mid = (lo + hi) >> 1
    const seg = segments[mid]
    if (effectiveMs < seg.startMs) {
      hi = mid - 1
    } else if (effectiveMs >= seg.endMs) {
      lo = mid + 1
    } else {
      return seg
    }
  }

  return null
}

/**
 * Generate an all-direction uniform solid hard outline (0 spread, ensuring a pure-black solid
 * hard edge with no blur or diffusion). Uses 16 primary directions + 8 secondary directions;
 * radius scales proportionally with font size (em).
 */
export function generateHardTextShadow(radiusEm = 0.065, color = '#000'): string {
  const shadows: string[] = []
  // Outer ring: 16 directions
  for (let i = 0; i < 16; i++) {
    const angle = (i * 2 * Math.PI) / 16
    const x = (Math.cos(angle) * radiusEm).toFixed(4)
    const y = (Math.sin(angle) * radiusEm).toFixed(4)
    shadows.push(`${x}em ${y}em 0 ${color}`)
  }
  // Inner ring: 8 directions, dense fill
  for (let i = 0; i < 8; i++) {
    const angle = (i * 2 * Math.PI) / 8
    const x = (Math.cos(angle) * (radiusEm * 0.55)).toFixed(4)
    const y = (Math.sin(angle) * (radiusEm * 0.55)).toFixed(4)
    shadows.push(`${x}em ${y}em 0 ${color}`)
  }
  return shadows.join(', ')
}

/** Default solid hard-outline text-shadow style */
export const SUBTITLE_HARD_TEXT_SHADOW = generateHardTextShadow(0.065, '#000')

export interface SubtitleLayoutStyle {
  fontSizePx: number
  bottomPx: number
  maxTextWidthPx: number
}

/**
 * Compute the best subtitle font size and position from the player component's own actual
 * size (not the whole screen):
 * - account for the effective rendered area after the video scales with object-contain;
 * - font size ~5.8% of the effective frame height (comfortable fullscreen reading ratio on
 *   mainstream players such as Bilibili/YouTube), with no low cap (supports 4K/2K high-DPI
 *   scaling);
 * - supports an optional fontScale multiplier (small 0.8x / standard 1.0x / large 1.25x /
 *   extra-large 1.5x);
 * - bottom margin smooth-adjusts with the effective frame position and control-bar visibility,
 *   avoiding black bars and controls;
 * - stays purely based on player size, fully decoupled from screen/window size.
 */
export function calculateSubtitleLayout(
  playerWidth: number,
  playerHeight: number,
  isControlsVisible: boolean,
  videoAspect: number = 16 / 9,
  fontScale: number = 0.8,
): SubtitleLayoutStyle {
  const safeScale = Number.isFinite(fontScale) && fontScale > 0 ? fontScale : 0.8

  if (playerWidth <= 0 || playerHeight <= 0) {
    return {
      fontSizePx: Math.round(22 * safeScale),
      bottomPx: isControlsVisible ? 68 : 24,
      maxTextWidthPx: 800,
    }
  }

  const safeAspect = Number.isFinite(videoAspect) && videoAspect > 0 ? videoAspect : 16 / 9
  const containerAspect = playerWidth / playerHeight

  let renderedWidth = playerWidth
  let renderedHeight = playerHeight

  if (containerAspect > safeAspect) {
    // Left/right black bars (pillarbox): actual frame height fills the player
    renderedHeight = playerHeight
    renderedWidth = playerHeight * safeAspect
  } else {
    // Top/bottom black bars (letterbox): actual frame width fills the player
    renderedWidth = playerWidth
    renderedHeight = playerWidth / safeAspect
  }

  // 5.8% of the effective frame height, floor 14px, ceiling relaxed to 140px (clear large text on 4K/2K fullscreen)
  const rawSize = renderedHeight * 0.058 * safeScale
  const fontSizePx = Math.round(Math.max(14, Math.min(140, rawSize)))

  // Top/bottom black bar height
  const letterboxBottom = Math.max(0, (playerHeight - renderedHeight) / 2)

  // Bottom margin: smooth avoidance when the control bar shows/hides
  const normalBottom = letterboxBottom + Math.round(renderedHeight * 0.04)
  const bottomPx = isControlsVisible
    ? Math.max(68, normalBottom + 24)
    : Math.max(18, normalBottom)

  const maxTextWidthPx = Math.round(Math.max(260, renderedWidth * 0.92))

  return { fontSizePx, bottomPx, maxTextWidthPx }
}
