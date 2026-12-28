/**
 * Opener for the 'sponsors list' tab, plus dynamic list data fetching.
 *
 * Core goals:
 * 1. Open the acknowledgements list tab in-app from the top-bar sponsor button, settings page, etc.
 * 2. Dynamically fetch the latest docs/sponsors.md from the project repo, so the list updates without
 *    repackaging the client;
 * 3. Include a local cache and built-in fallback, opening instantly offline or with no network.
 */

import defaultSponsorsMarkdown from '../../docs/sponsors.md?raw'
import { t } from '../i18n'
import { native } from './native'

/** Authoritative fetch locations for the sponsors list in the remote repo (primary + mirror) */
export const SPONSORS_REPO_URLS = [
  'https://raw.githubusercontent.com/maplexrain/unyra/main/docs/sponsors.md',
  'https://ghproxy.net/https://raw.githubusercontent.com/maplexrain/unyra/main/docs/sponsors.md',
  'https://cdn.jsdelivr.net/gh/maplexrain/unyra@main/docs/sponsors.md',
]

export const SPONSORS_CACHE_KEY = 'unyra_sponsors_md_cache'

let opener: (() => void) | null = null

export function setSponsorsOpener(fn: (() => void) | null): void {
  opener = fn
}

/** Open the sponsors list tab (silent if not mounted) */
export function openSponsorsTab(): void {
  opener?.()
}

/** Validate whether the text is a legal sponsors-list Markdown document */
export function isValidSponsorMarkdown(text: unknown): boolean {
  if (typeof text !== 'string') return false
  const trimmed = text.trim()
  return (
    trimmed.length > 20 &&
    (trimmed.includes('Sponsors') || trimmed.includes('Sponsor') || trimmed.includes('Acknowledgements'))
  )
}

/** Get the Markdown for initial render (local cache first; otherwise the built-in bundled fallback) */
export function getInitialSponsorsMarkdown(): string {
  try {
    if (typeof localStorage !== 'undefined') {
      const cached = localStorage.getItem(SPONSORS_CACHE_KEY)
      if (cached && isValidSponsorMarkdown(cached)) {
        return cached
      }
    }
  } catch {}
  return defaultSponsorsMarkdown
}

/** Try fetching the list from one given URL (with timeout circuit breaker) */
async function fetchOneUrl(url: string, timeoutMs = 4000): Promise<string | null> {
  const cacheBuster = `${url.includes('?') ? '&' : '?'}_t=${Date.now()}`
  const targetUrl = `${url}${cacheBuster}`

  // 1. Prefer main-process web.fetch (natively bypasses CORS on Electron desktop and attaches a browser UA)
  try {
    const res = await Promise.race([
      native().web.fetch(targetUrl),
      new Promise<null>((_, reject) => setTimeout(() => reject(new Error('timeout')), timeoutMs)),
    ])
    if (res && res.ok && typeof res.text === 'string' && isValidSponsorMarkdown(res.text)) {
      return res.text
    }
  } catch {}

  // 2. Fall back to the environment's native fetch (web browser mode or unit test environment)
  try {
    if (typeof fetch === 'function') {
      const controller = typeof AbortController !== 'undefined' ? new AbortController() : null
      const timer = controller ? setTimeout(() => controller.abort(), timeoutMs) : null
      try {
        const resp = await fetch(targetUrl, {
          signal: controller?.signal,
          headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)' },
        })
        if (resp.ok) {
          const text = await resp.text()
          if (isValidSponsorMarkdown(text)) {
            return text
          }
        }
      } finally {
        if (timer) clearTimeout(timer)
      }
    }
  } catch {}

  return null
}

export interface FetchSponsorsResult {
  ok: boolean
  content: string
  fromRemote: boolean
  error?: string
}

/**
 * Fetch the latest docs/sponsors.md from the remote project repo.
 * On success it is persisted automatically to the local localStorage cache.
 */
export async function fetchLatestSponsorsMarkdown(customUrls?: string[]): Promise<FetchSponsorsResult> {
  const urls = customUrls || SPONSORS_REPO_URLS

  for (const url of urls) {
    try {
      const text = await fetchOneUrl(url)
      if (text) {
        try {
          if (typeof localStorage !== 'undefined') {
            localStorage.setItem(SPONSORS_CACHE_KEY, text)
          }
        } catch {}
        return { ok: true, content: text, fromRemote: true }
      }
    } catch {}
  }

  // All remote fetches failed; fall back to the local cache or the bundled package
  const fallback = getInitialSponsorsMarkdown()
  return {
    ok: false,
    content: fallback,
    fromRemote: false,
    error: t('Remote fetch failed; showing the local cache'),
  }
}

export interface SponsorItem {
  name: string
  channel: string
  date: string
}

/** Number of calendar days (today included) shown in the top-bar sponsor tooltip. */
export const RECENT_SPONSOR_DAYS = 7

/**
 * Sponsors who prefer anonymity use their tip timestamp as the placeholder name.
 * Match H:MM, HH:MM, H:MM:SS or HH:MM:SS (24-hour clock).
 */
export function isTimePlaceholderName(name: string): boolean {
  return /^(?:[01]?\d|2[0-3]):[0-5]\d(?::[0-5]\d)?$/.test(name.trim())
}

function localDateKey(date: Date): string {
  const year = date.getFullYear()
  const month = String(date.getMonth() + 1).padStart(2, '0')
  const day = String(date.getDate()).padStart(2, '0')
  return `${year}-${month}-${day}`
}

/**
 * Keep only sponsors dated within the last N calendar days (today included).
 * Dates are YYYY-MM-DD in docs/sponsors.md; malformed or out-of-window entries are omitted.
 */
export function filterRecentSponsors(
  items: SponsorItem[],
  now: number | Date = Date.now(),
  days = RECENT_SPONSOR_DAYS,
): SponsorItem[] {
  const base = new Date(now)
  if (Number.isNaN(base.getTime())) return items
  const today = localDateKey(base)
  const start = new Date(base.getFullYear(), base.getMonth(), base.getDate())
  start.setDate(start.getDate() - Math.max(0, days - 1))
  const cutoff = localDateKey(start)
  return items.filter(
    (item) => /^\d{4}-\d{2}-\d{2}$/.test(item.date) && item.date >= cutoff && item.date <= today,
  )
}

/**
 * Parse sponsor table rows from docs/sponsors.md, returning a structured list.
 * Adaptively recognizes header column names, and cleans Markdown formatting (e.g. **bold**, links).
 */
export function parseSponsorsMarkdown(md: string): SponsorItem[] {
  if (typeof md !== 'string') return []
  const lines = md.split(/\r?\n/)
  const items: SponsorItem[] = []
  let tableStarted = false
  let nameCol = 0
  let channelCol = 1
  let dateCol = 2

  for (const line of lines) {
    const trimmed = line.trim()
    if (!trimmed) continue

    // End the table scan at the next section heading
    if (tableStarted && trimmed.startsWith('#')) {
      tableStarted = false
      continue
    }

    if (trimmed.includes('|')) {
      const rawCells = trimmed.replace(/^\||\|$/g, '').split('|').map((c) => c.trim())
      if (rawCells.length >= 2) {
        // Check whether this is the header row
        if (rawCells.some((c) => c.includes('Sponsor') || c.includes('Acknowledgements') || c.includes('Name'))) {
          tableStarted = true
          const idxName = rawCells.findIndex((c) => c.includes('Sponsor') || c.includes('Name') || c.includes('Nickname'))
          const idxChan = rawCells.findIndex((c) => c.includes('Channel') || c.includes('Platform') || c.includes('Method'))
          const idxDate = rawCells.findIndex((c) => c.includes('Date') || c.includes('Time'))
          if (idxName !== -1) nameCol = idxName
          if (idxChan !== -1) channelCol = idxChan
          if (idxDate !== -1) dateCol = idxDate
          continue
        }
        // Separator row | :--- | :--- |
        if (rawCells.every((c) => /^:?-+:?$/.test(c))) {
          tableStarted = true
          continue
        }
        // Data row
        if (tableStarted) {
          const clean = (val: string | undefined) =>
            (val || '').replace(/^\*+|\*+$/g, '').replace(/\[(.*?)\]\(.*?\)/g, '$1').trim()
          const name = clean(rawCells[nameCol])
          if (!name) continue
          const channel = clean(rawCells[channelCol]) || 'WeChat Appreciation'
          const date = clean(rawCells[dateCol]) || ''
          items.push({ name, channel, date })
        }
      }
    }
  }
  return items
}
