/**
 * Video hyperlink protocol and parsing:
 * - Protocol: `moji:video` or `moji:video/<videoId>?p=<page>&t=<time>`
 * - Used to jump directly to a specific selection (part) and time coordinate of a video when clicked
 *   in docs, notes, or interactive components.
 *
 * Supported syntax:
 * 1. `moji:video?p=2&t=01:23` (selection 2 of the current video, 01:23 point)
 * 2. `moji:video?t=01:23` (01:23 point of the current video)
 * 3. `moji:video/<videoId>?p=2&t=01:23` (selection 2 of the given video resource, 01:23 point)
 * 4. Time formats: `01:23` (min:sec), `01:23:45` (hr:min:sec), `83` or `83s` (seconds), `83000ms` (milliseconds).
 */

import { formatClock } from '../video/transcript'

export const VIDEO_LINK_SCHEME = 'unyra:video'

export interface VideoJumpTarget {
  /** Video resource id or video node id (optional; omitted means the current video) */
  videoId?: string
  /** Video node id (optional) */
  videoNodeId?: string
  /** Selection number (1-based; e.g. 1 = P1, 2 = P2) */
  page?: number
  /** Time coordinate (milliseconds) */
  timeMs?: number
  /** Original time string (e.g. "01:23") */
  rawTime?: string
}

/**
 * Parse a time string to milliseconds
 * - "01:23" -> 83000
 * - "01:23:45" -> 5025000
 * - "83" / "83s" -> 83000
 * - "83000ms" -> 83000
 */
export function parseTimeStringToMs(raw: string): number | null {
  const str = raw.trim().toLowerCase()
  if (!str) return null

  // 1. Millisecond format: 83000ms
  if (str.endsWith('ms')) {
    const num = Number(str.slice(0, -2))
    return Number.isFinite(num) && num >= 0 ? Math.round(num) : null
  }

  // 2. Seconds format: 83s
  if (str.endsWith('s')) {
    const num = Number(str.slice(0, -1))
    return Number.isFinite(num) && num >= 0 ? Math.round(num * 1000) : null
  }

  // 3. Clock colon format: MM:SS or HH:MM:SS
  if (str.includes(':')) {
    const parts = str.split(':').map((p) => Number(p.trim()))
    if (parts.some((p) => !Number.isFinite(p) || p < 0)) return null
    if (parts.length === 2) {
      const [m, s] = parts
      return Math.round((m * 60 + s) * 1000)
    }
    if (parts.length === 3) {
      const [h, m, s] = parts
      return Math.round((h * 3600 + m * 60 + s) * 1000)
    }
    return null
  }

  // 4. Plain number (if under 10000 defaults to seconds, otherwise taken as milliseconds)
  const num = Number(str)
  if (Number.isFinite(num) && num >= 0) {
    return num < 10000 ? Math.round(num * 1000) : Math.round(num)
  }

  return null
}

/**
 * Whether the href is an moji:video protocol link
 */
export function isVideoHref(href: string | null | undefined): boolean {
  if (!href) return false
  const h = href.trim().toLowerCase()
  return (
    h === 'unyra:video' ||
    h.startsWith('unyra:video?') ||
    h.startsWith('unyra:video/') ||
    h.startsWith('unyra:video#') ||
    h === 'moji:video' ||
    h.startsWith('moji:video?') ||
    h.startsWith('moji:video/') ||
    h.startsWith('moji:video#')
  )
}

/**
 * Parse an href in the unyra:video / moji:video protocol
 */
export function parseVideoHref(href: string | null | undefined): VideoJumpTarget | null {
  if (!isVideoHref(href)) return null
  const raw = href!.trim()
  const lower = raw.toLowerCase()
  const schemeLen = lower.startsWith('unyra:video') ? 'unyra:video'.length : 'moji:video'.length
  const pathAndQuery = raw.slice(schemeLen)

  let pathPart = ''
  let queryPart = ''
  let hashPart = ''

  // Extract hash and query
  const hashIdx = pathAndQuery.indexOf('#')
  let beforeHash = pathAndQuery
  if (hashIdx >= 0) {
    beforeHash = pathAndQuery.slice(0, hashIdx)
    hashPart = pathAndQuery.slice(hashIdx + 1)
  }

  const queryIdx = beforeHash.indexOf('?')
  if (queryIdx >= 0) {
    pathPart = beforeHash.slice(0, queryIdx)
    queryPart = beforeHash.slice(queryIdx + 1)
  } else {
    pathPart = beforeHash
  }

  // Clean the path part: e.g. /v123 or /p2
  pathPart = pathPart.replace(/^\/+/, '').trim()

  const target: VideoJumpTarget = {}

  // 1. Derive videoId / videoNodeId or p<N> from the path
  if (pathPart) {
    const pMatch = pathPart.match(/^p(\d+)$/i)
    if (pMatch) {
      target.page = Number(pMatch[1])
    } else {
      target.videoId = decodeURIComponent(pathPart)
    }
  }

  // 2. Extract p, page, t, time from query params
  if (queryPart) {
    try {
      const params = new URLSearchParams(queryPart)
      const pVal = params.get('p') || params.get('page')
      if (pVal) {
        const pNum = Number(pVal.replace(/^p/i, ''))
        if (Number.isFinite(pNum) && pNum > 0) target.page = pNum
      }

      const tVal = params.get('t') || params.get('time')
      if (tVal) {
        target.rawTime = tVal
        const ms = parseTimeStringToMs(tVal)
        if (ms !== null) target.timeMs = ms
      }

      const idVal = params.get('id') || params.get('videoId')
      if (idVal && !target.videoId) {
        target.videoId = idVal
      }
    } catch {}
  }

  // 3. Fill in time or selection from the hash (e.g. #01:23 or #t=01:23 or #p2)
  if (hashPart) {
    const cleanHash = decodeURIComponent(hashPart).trim()
    const pMatch = cleanHash.match(/^p(\d+)$/i)
    if (pMatch && !target.page) {
      target.page = Number(pMatch[1])
    } else {
      const tMatch = cleanHash.match(/^(?:t=)?([0-9:]+[a-z]*)$/i)
      if (tMatch && target.timeMs === undefined) {
        target.rawTime = tMatch[1]
        const ms = parseTimeStringToMs(tMatch[1])
        if (ms !== null) target.timeMs = ms
      }
    }
  }

  return target
}

/**
 * Build a standard moji:video protocol href
 */
export function videoLinkHref(opts: {
  videoId?: string
  videoNodeId?: string
  page?: number
  timeMs?: number
}): string {
  const base = opts.videoNodeId
    ? `${VIDEO_LINK_SCHEME}/${encodeURIComponent(opts.videoNodeId)}`
    : opts.videoId
      ? `${VIDEO_LINK_SCHEME}/${encodeURIComponent(opts.videoId)}`
      : VIDEO_LINK_SCHEME

  const params = new URLSearchParams()
  if (opts.page !== undefined && opts.page > 0) {
    params.set('p', String(opts.page))
  }
  if (opts.timeMs !== undefined && opts.timeMs >= 0) {
    params.set('t', formatClock(opts.timeMs))
  }

  const query = params.toString().replace(/%3A/gi, ':')
  return query ? `${base}?${query}` : base
}

/**
 * Build the hyperlink text for inserting into a Markdown note
 * e.g. `[P2 01:23](moji:video?p=2&t=01:23)` or `[01:23](moji:video?t=01:23)`
 */
export function videoLinkMarkdown(opts: {
  label?: string
  page?: number
  timeMs: number
  videoId?: string
  videoNodeId?: string
}): string {
  const clock = formatClock(opts.timeMs)
  const defaultLabel = opts.page !== undefined && opts.page > 0 ? `P${opts.page} ${clock}` : clock
  const text = opts.label || defaultLabel
  const href = videoLinkHref({
    page: opts.page,
    timeMs: opts.timeMs,
    videoId: opts.videoId,
    videoNodeId: opts.videoNodeId,
  })
  return `[${text}](${href})`
}

/** Registry for video-link click jump handling */
let videoHandler: ((target: VideoJumpTarget) => void) | null = null

export function setVideoLinkHandler(fn: ((target: VideoJumpTarget) => void) | null): () => void {
  videoHandler = fn
  return () => {
    if (videoHandler === fn) {
      videoHandler = null
    }
  }
}

export function handleVideoLink(input: VideoJumpTarget | string): boolean {
  const target = typeof input === 'string' ? parseVideoHref(input) : input
  if (!target) return false
  if (videoHandler) {
    videoHandler(target)
  }
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('unyra:video:jump', { detail: target }))
    window.dispatchEvent(new CustomEvent('moji:video:jump', { detail: target }))
  }
  return true
}

/** Parse an unyra:video / moji:video link from a click event and trigger the jump; returns whether it matched */
export function tryVideoLinkFromEvent(event: { target: EventTarget | null }): boolean {
  const target = event.target
  if (!(target instanceof Element)) return false
  const anchor = target.closest('a[href^="unyra:video"], a[href^="moji:video"], a[href^="UNYRA:VIDEO"], a[href^="MOJI:VIDEO"]')
  if (!anchor) return false
  const href = anchor.getAttribute('href')
  const parsed = parseVideoHref(href)
  if (!parsed) return false
  handleVideoLink(parsed)
  return true
}
