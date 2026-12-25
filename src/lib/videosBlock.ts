/**
 * videos fence: parse ```videos code blocks in the document into a linked-video-selection display
 * component.
 *
 * Syntax:
 * ```videos
 * {{videoNodeUUID}}
 * {{ range }}
 * ```
 * First line: the video node's UUID.
 * Second line: selection range, e.g. `1-20, 23, 29-30` or `all`.
 */
import { t } from '../i18n'
import type { FenceRenderContext } from './fenceContext'

/** videos selection fence language */
export const VIDEOS_LANG = 'videos'

export interface VideoEpisodeItem {
  page: number
  title: string
  source?: string
  durationMs?: number
}

export interface VideoBlockData {
  videoTitle: string
  pluginName?: string
  episodes: VideoEpisodeItem[]
}

export interface VideoBlockHost {
  getVideoData: (videoNodeUuid: string) => Promise<VideoBlockData | null> | VideoBlockData | null
  onOpenEpisode: (videoNodeUuid: string, episode: VideoEpisodeItem) => void
}

let currentHost: VideoBlockHost | null = null
const hostListeners = new Set<() => void>()

export function setVideoBlockHost(host: VideoBlockHost | null): void {
  if (currentHost === host) return
  currentHost = host
  for (const cb of hostListeners) {
    try {
      cb()
    } catch (err) {
      console.warn('[videosBlock] host listener error', err)
    }
  }
}

export function videoBlockHost(): VideoBlockHost | null {
  return currentHost
}

export function subscribeVideoBlockHost(cb: () => void): () => void {
  hostListeners.add(cb)
  return () => {
    hostListeners.delete(cb)
  }
}

/**
 * Sanitize a model- or hand-written video node UUID: strip template wrappers {{ }}, prefixes
 * (uuid:, videoNodeUUID:) and quotes.
 */
export function cleanVideoNodeUuid(raw: string): string {
  let s = (raw ?? '').trim()
  s = s.replace(/^\{\{\s*|\s*\}\}$/g, '').replace(/^\{\s*|\s*\}$/g, '')
  s = s.replace(/^(?:uuid|videoNodeUUID|videoNodeId|videoId|nodeId|video)\s*[:：]\s*/i, '')
  s = s.replace(/^["'`]|["'`]$/g, '').trim()
  if (s.toLowerCase() === 'videonodeuuid') return ''
  return s
}

/**
 * Sanitize a selection range string: strip template wrappers {{ }}, prefixes (range:, selection:), etc.
 */
export function cleanRangeText(raw: string): string {
  let s = (raw ?? '').trim()
  s = s.replace(/^\{\{\s*|\s*\}\}$/g, '').replace(/^\{\s*|\s*\}$/g, '')
  s = s.replace(/^(?:range|ranges|episodes|selection)\s*[:：]\s*/i, '')
  return s.trim()
}

function isRangeOnly(str: string): boolean {
  const s = cleanRangeText(str).toLowerCase()
  if (!s || s === 'all' || s === '*') return true
  return /^[pp\d\s,~\-;；]+$/i.test(s)
}

/**
 * Parse a selection range string: e.g. `1-20, 23, 29-30` or `1~5, 8` or `all`.
 */
export function parseEpisodeRange(rangeText: string): number[] | 'all' {
  const raw = cleanRangeText(rangeText)
  if (!raw || raw.toLowerCase() === 'all' || raw === '*') return 'all'

  // Split on comma, semicolon, or whitespace
  const tokens = raw.split(/[,，;；\s]+/).map((s) => s.trim()).filter(Boolean)
  const numbers = new Set<number>()

  for (const token of tokens) {
    // Match range expressions such as 1-20, 1~20, 1 to 20, 1 through 20, P1-P20
    const rangeMatch = token.match(/^[Pp]?(\d+)\s*[-~]\s*[Pp]?(\d+)$/)
    if (rangeMatch) {
      const start = parseInt(rangeMatch[1], 10)
      const end = parseInt(rangeMatch[2], 10)
      const min = Math.max(1, Math.min(start, end))
      const max = Math.max(start, end)
      for (let i = min; i <= max; i++) {
        numbers.add(i)
      }
      continue
    }

    // Match a single number (supports P1, p2)
    const singleMatch = token.match(/^[Pp]?(\d+)$/)
    if (singleMatch) {
      const n = parseInt(singleMatch[1], 10)
      if (n > 0) numbers.add(n)
    }
  }

  if (numbers.size === 0) return 'all'
  return Array.from(numbers).sort((a, b) => a - b)
}

/**
 * Parse the videos fence source.
 */
export function parseVideosBlock(source: string): {
  videoNodeUuid: string
  rangeText: string
  episodesRange: number[] | 'all'
} {
  const lines = source
    .trim()
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0 && !l.startsWith('//') && !l.startsWith('#'))

  let line0 = lines[0] ?? ''
  let line1 = lines.slice(1).join(', ')

  // Tolerance: if there is only 1 line and it is a selection range (e.g. 1-20)
  if (lines.length === 1 && isRangeOnly(line0)) {
    line1 = line0
    line0 = ''
  } else if (lines.length >= 2 && isRangeOnly(line0) && !isRangeOnly(line1)) {
    // Tolerance: swap the two lines if reversed
    const tmp = line0
    line0 = line1
    line1 = tmp
  }

  const videoNodeUuid = cleanVideoNodeUuid(line0)
  const rangeText = cleanRangeText(line1)
  const episodesRange = parseEpisodeRange(rangeText)

  return { videoNodeUuid, rangeText, episodesRange }
}

/**
 * Synchronously produce the placeholder container.
 */
export function videosBlock(source: string, ctx: FenceRenderContext): string {
  const { videoNodeUuid, rangeText } = parseVideosBlock(source)

  return (
    `<div class="moji-videos-block my-3 rounded-xl border border-line/70 bg-surface/50 dark:bg-surface/30 p-3 shadow-xs" ` +
    `data-video-node="${ctx.attr(videoNodeUuid)}" data-range="${ctx.attr(rangeText)}">` +
    `<div class="moji-videos-placeholder flex items-center gap-2 text-xs text-ink-soft animate-pulse">` +
    `<svg class="w-4 h-4 animate-spin text-seal" fill="none" viewBox="0 0 24 24">` +
    `<circle class="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" stroke-width="4"></circle>` +
    `<path class="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v8H4z"></path>` +
    `</svg>` +
    `<span>${ctx.escape(t('Loading video episode chain…'))}</span>` +
    `</div>` +
    `</div>`
  )
}

/** In-memory cache, avoiding repeated parsing when switching tabs or re-rendering frequently */
const videoDataCache = new Map<string, { data: VideoBlockData | null; at: number }>()
const inFlightRequests = new Map<string, Promise<VideoBlockData | null>>()
const CACHE_TTL_MS = 60_000
const CACHE_ERROR_TTL_MS = 3_000

/**
 * Mount the interactive selection-link component asynchronously after DOM submission.
 */
export function hydrateVideos(root: HTMLElement): () => void {
  let unsub: (() => void) | null = null

  const run = () => {
    const blocks = root.querySelectorAll<HTMLElement>('.moji-videos-block[data-video-node]')
    if (!blocks.length) return

    const host = videoBlockHost()
    if (!host) {
      if (!unsub) {
        unsub = subscribeVideoBlockHost(() => {
          run()
        })
      }
      return
    }

    if (unsub) {
      unsub()
      unsub = null
    }

    for (const block of blocks) {
      if (block.dataset.hydrated === 'true') continue

      const videoNodeUuid = block.dataset.videoNode ?? ''
      const rangeText = block.dataset.range ?? ''
      const episodesRange = parseEpisodeRange(rangeText)

      const renderData = (data: VideoBlockData | null) => {
        block.dataset.hydrated = 'true'
        if (!data) {
          block.innerHTML =
            `<div class="flex items-center gap-2 text-xs text-ink-faint">` +
            `<svg class="w-4 h-4 text-ink-faint shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor"><circle cx="12" cy="12" r="10" stroke-width="1.5"/><path stroke-width="1.5" d="m15 9-6 6m0-6 6 6"/></svg>` +
            `<span>${t('No bound video resource or no episodes (node: {0})', (videoNodeUuid || 'auto-matched').slice(0, 8))}</span>` +
            `</div>`
          return
        }

        const allEpisodes = data.episodes ?? []
        const matched =
          episodesRange === 'all'
            ? allEpisodes
            : allEpisodes.filter((ep) => episodesRange.includes(ep.page))

        if (!matched.length) {
          block.innerHTML =
            `<div class="flex flex-col gap-1 text-xs text-ink-soft">` +
            `<div class="font-medium text-ink">${t('Video: {0}', data.videoTitle)}</div>` +
            `<div class="text-[11px] text-ink-faint">${t('Range "{0}" matched no valid episode (video has {1} episodes)', rangeText || 'all', allEpisodes.length)}</div>` +
            `</div>`
          return
        }

        // Render the card header
        const headerHtml =
          `<div class="flex items-center justify-between gap-2 border-b border-line/50 pb-2 mb-2">` +
          `<div class="flex items-center gap-2 min-w-0">` +
          `<span class="flex h-5 w-5 shrink-0 items-center justify-center rounded bg-seal/15 text-seal-deep">` +
          `<svg class="w-3 h-3" fill="currentColor" viewBox="0 0 24 24"><polygon points="6 3 20 12 6 21 6 3"/></svg>` +
          `</span>` +
          `<span class="truncate text-xs font-semibold text-ink" title="${data.videoTitle}">${data.videoTitle}</span>` +
          `</div>` +
          `<span class="shrink-0 rounded bg-line/60 px-1.5 py-0.5 text-[10px] font-medium text-ink-soft">` +
          `${t('{0} lectures', matched.length)}` +
          `</span>` +
          `</div>`

        // Render the selection grid
        const grid = document.createElement('div')
        grid.className = 'grid grid-cols-1 sm:grid-cols-2 gap-1.5'

        for (const ep of matched) {
          const btn = document.createElement('button')
          btn.type = 'button'
          btn.className =
            'group flex items-center gap-2 rounded-lg border border-line/60 bg-surface/80 px-2.5 py-1.5 text-left text-xs text-ink transition hover:border-seal/50 hover:bg-seal/[0.07] hover:text-seal-deep cursor-pointer'
          btn.title = t('Click to play: {0}', ep.title)

          const badge = document.createElement('span')
          badge.className =
            'flex h-4 min-w-5 px-1 items-center justify-center rounded bg-line/80 text-[10px] font-bold text-ink-soft group-hover:bg-seal/20 group-hover:text-seal-deep shrink-0'
          badge.textContent = `P${ep.page}`

          const titleSpan = document.createElement('span')
          titleSpan.className = 'truncate min-w-0 flex-1 font-medium'
          titleSpan.textContent = ep.title

          const playIcon = document.createElement('span')
          playIcon.className = 'opacity-0 group-hover:opacity-100 transition shrink-0 text-seal'
          playIcon.innerHTML = `<svg class="w-3 h-3" fill="currentColor" viewBox="0 0 24 24"><polygon points="6 3 20 12 6 21 6 3"/></svg>`

          btn.appendChild(badge)
          btn.appendChild(titleSpan)
          btn.appendChild(playIcon)

          btn.addEventListener('click', (e) => {
            e.preventDefault()
            e.stopPropagation()
            const liveHost = videoBlockHost()
            if (liveHost) {
              liveHost.onOpenEpisode(videoNodeUuid, ep)
            }
          })

          grid.appendChild(btn)
        }

        block.innerHTML = headerHtml
        block.appendChild(grid)
      }

      const cached = videoDataCache.get(videoNodeUuid)
      if (cached && Date.now() - cached.at < (cached.data ? CACHE_TTL_MS : CACHE_ERROR_TTL_MS)) {
        renderData(cached.data)
        continue
      }

      let p = inFlightRequests.get(videoNodeUuid)
      if (!p) {
        p = Promise.resolve(host.getVideoData(videoNodeUuid))
          .then((res) => {
            videoDataCache.set(videoNodeUuid, { data: res, at: Date.now() })
            return res
          })
          .catch((err) => {
            console.warn('[videosBlock] Failed to load episode list:', err)
            videoDataCache.set(videoNodeUuid, { data: null, at: Date.now() })
            return null
          })
          .finally(() => {
            inFlightRequests.delete(videoNodeUuid)
          })
        inFlightRequests.set(videoNodeUuid, p)
      }

      p.then((res) => {
        renderData(res)
      })
    }
  }

  run()

  return () => {
    if (unsub) {
      unsub()
      unsub = null
    }
  }
}

/**
 * videos syntax guide for the teaching agent (used in the system prompt and guides).
 */
export const VIDEOS_SYNTAX_GUIDE = `Video episode playlist: use three backticks + videos to insert an episode navigation component bound to a video node.
Syntax:
\`\`\`videos
{{videoNodeUUID}}
{{ range }}
\`\`\`
- The first line must be the video node's UUID (write the target video node's actual uuid string, i.e. the target parameter).
- The second line is the episode range to display, e.g. 1-20, 23, 29-30 or all (single episode as a number, ranges joined by hyphens, multiple ranges separated by commas).`;
