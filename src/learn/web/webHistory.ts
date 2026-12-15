/**
 * Built-in browser history management: stored in localStorage, for address-bar live
 * search and autocomplete.
 */

export interface WebHistoryEntry {
  url: string
  title: string
  favicon?: string
  lastVisited: number
  visitCount: number
}

const STORAGE_KEY = 'moji:web:history'
const MAX_HISTORY_ENTRIES = 500

function getStorage(): Storage | null {
  try {
    if (typeof localStorage !== 'undefined') {
      return localStorage
    }
  } catch {
    // ignore
  }
  return null
}

/** Read all history entries (most recent visit first) */
export function loadWebHistory(): WebHistoryEntry[] {
  try {
    const storage = getStorage()
    if (!storage) return []
    const raw = storage.getItem(STORAGE_KEY)
    if (!raw) return []
    const parsed = JSON.parse(raw) as unknown
    if (!Array.isArray(parsed)) return []
    return parsed.filter((item): item is WebHistoryEntry => {
      return (
        item &&
        typeof item === 'object' &&
        typeof item.url === 'string' &&
        typeof item.title === 'string' &&
        typeof item.lastVisited === 'number'
      )
    })
  } catch {
    return []
  }
}

/** Persist history to localStorage */
function saveWebHistory(entries: WebHistoryEntry[]): void {
  try {
    const storage = getStorage()
    if (!storage) return
    storage.setItem(STORAGE_KEY, JSON.stringify(entries.slice(0, MAX_HISTORY_ENTRIES)))
  } catch {
    // Ignore storage-quota-exceeded errors
  }
}

/** Record a visit or update title/icon */
export function recordWebHistory(url: string, title?: string, favicon?: string): void {
  const trimmedUrl = url.trim()
  if (!trimmedUrl || !/^https?:\/\//i.test(trimmedUrl)) return

  const list = loadWebHistory()
  const existingIndex = list.findIndex((x) => x.url === trimmedUrl)
  const now = Date.now()

  if (existingIndex >= 0) {
    const existing = list[existingIndex]
    const updated: WebHistoryEntry = {
      ...existing,
      title: title?.trim() || existing.title || trimmedUrl,
      favicon: favicon || existing.favicon,
      lastVisited: now,
      visitCount: (existing.visitCount || 1) + 1,
    }
    // Move to the front
    list.splice(existingIndex, 1)
    list.unshift(updated)
  } else {
    const newEntry: WebHistoryEntry = {
      url: trimmedUrl,
      title: title?.trim() || trimmedUrl,
      favicon,
      lastVisited: now,
      visitCount: 1,
    }
    list.unshift(newEntry)
  }

  saveWebHistory(list)
}

/** Update only an existing web page's title or icon (does not re-add visitCount) */
export function updateWebHistoryMeta(url: string, meta: { title?: string; favicon?: string }): void {
  const trimmedUrl = url.trim()
  if (!trimmedUrl) return

  const list = loadWebHistory()
  const target = list.find((x) => x.url === trimmedUrl)
  if (!target) return

  let changed = false
  if (meta.title && meta.title.trim() && target.title !== meta.title.trim()) {
    target.title = meta.title.trim()
    changed = true
  }
  if (meta.favicon && target.favicon !== meta.favicon) {
    target.favicon = meta.favicon
    changed = true
  }

  if (changed) {
    saveWebHistory(list)
  }
}

/** Match history entries by the input keyword */
export function searchWebHistory(query: string, maxResults = 8): WebHistoryEntry[] {
  const q = query.trim().toLowerCase()
  const list = loadWebHistory()
  if (!q) return list.slice(0, maxResults)

  return list
    .filter((item) => {
      const urlMatch = item.url.toLowerCase().includes(q)
      const titleMatch = item.title.toLowerCase().includes(q)
      return urlMatch || titleMatch
    })
    .sort((a, b) => {
      // Prefix hit first
      const aUrlStarts = a.url.toLowerCase().startsWith(q) || a.url.toLowerCase().replace(/^https?:\/\//, '').startsWith(q)
      const bUrlStarts = b.url.toLowerCase().startsWith(q) || b.url.toLowerCase().replace(/^https?:\/\//, '').startsWith(q)
      if (aUrlStarts && !bUrlStarts) return -1
      if (!aUrlStarts && bUrlStarts) return 1

      // Then visit count
      if ((b.visitCount || 1) !== (a.visitCount || 1)) {
        return (b.visitCount || 1) - (a.visitCount || 1)
      }
      return b.lastVisited - a.lastVisited
    })
    .slice(0, maxResults)
}

/** Delete one history entry */
export function removeWebHistoryEntry(url: string): void {
  const list = loadWebHistory().filter((x) => x.url !== url)
  saveWebHistory(list)
}

/** Clear all history entries */
export function clearAllWebHistory(): void {
  try {
    const storage = getStorage()
    if (!storage) return
    storage.removeItem(STORAGE_KEY)
  } catch {
    // Ignore errors
  }
}
