/**
 * Watch position of message videos (per device, per file).
 *
 * A video plays inline now: muted while it is on screen, paused when it scrolls away, no controls
 * until the message is opened. That means the reader comes back to a clip after a scroll and expects
 * to continue where they stopped — so the position is remembered every three seconds while playing.
 *
 * Why localStorage and not the learn store: this is per-device UI state (which second I was at on
 * this machine), not project data; it must never enter a conversation, a prompt, or an export, and it
 * has to keep working before any goal is loaded. Same discipline as the PDF annotation cache and the
 * message read index (see pdfAnnotations / messageReadIndex).
 */
import type { MessageFile } from '../../../agent/types'

const STORE_KEY = 'moji:video-progress:v1'
/** Cap on remembered clips: oldest rows are dropped first, so the map cannot grow without bound */
export const VIDEO_PROGRESS_MAX = 200
/** A resume closer than this to the end is treated as 'watched' and starts over */
export const VIDEO_PROGRESS_TAIL = 3

export interface VideoProgress {
  /** Seconds into the clip */
  t: number
  /** Clip length when known (seconds): a later shorter read means the file changed */
  d?: number
  /** Wall clock of the last write, used only to evict the oldest entries */
  ts: number
}

/** Stable identity of a clip inside a message: its user-relative path, else the absolute path, else the bare name */
export function videoProgressKey(file: MessageFile): string {
  return (file.rel || file.path || file.name || '').trim()
}

function readAll(): Record<string, VideoProgress> {
  try {
    const raw = localStorage.getItem(STORE_KEY)
    if (!raw) return {}
    const parsed: unknown = JSON.parse(raw)
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {}
    const out: Record<string, VideoProgress> = {}
    for (const [key, value] of Object.entries(parsed as Record<string, unknown>)) {
      const v = value as Partial<VideoProgress> | null
      if (!v || typeof v.t !== 'number' || !Number.isFinite(v.t) || v.t < 0) continue
      out[key] = {
        t: v.t,
        ...(typeof v.d === 'number' && Number.isFinite(v.d) ? { d: v.d } : {}),
        ts: typeof v.ts === 'number' && Number.isFinite(v.ts) ? v.ts : 0,
      }
    }
    return out
  } catch {
    // A corrupted entry must never break the message list: drop it and start clean.
    return {}
  }
}

function writeAll(all: Record<string, VideoProgress>): void {
  try {
    const keys = Object.keys(all)
    if (keys.length > VIDEO_PROGRESS_MAX) {
      const kept = keys
        .sort((a, b) => (all[a]!.ts ?? 0) - (all[b]!.ts ?? 0))
        .slice(keys.length - VIDEO_PROGRESS_MAX)
      const trimmed: Record<string, VideoProgress> = {}
      for (const key of kept) trimmed[key] = all[key]!
      localStorage.setItem(STORE_KEY, JSON.stringify(trimmed))
      return
    }
    localStorage.setItem(STORE_KEY, JSON.stringify(all))
  } catch {
    // Quota / private mode: remembering a position is best-effort, playback must not fail because of it.
  }
}

/** Saved position in seconds (0 when there is none, or when the clip was watched to the end) */
export function savedVideoPosition(key: string): number {
  if (!key) return 0
  const entry = readAll()[key]
  if (!entry) return 0
  if (entry.d && entry.t >= entry.d - VIDEO_PROGRESS_TAIL) return 0
  return entry.t
}

/** Remember the current second; `duration` lets a finished clip be forgotten instead of resumed at the tail */
export function rememberVideoPosition(key: string, seconds: number, duration?: number): void {
  if (!key || !Number.isFinite(seconds) || seconds < 0) return
  const all = readAll()
  if (Number.isFinite(duration) && duration && seconds >= duration - VIDEO_PROGRESS_TAIL) {
    if (!all[key]) return
    delete all[key]
    writeAll(all)
    return
  }
  if (seconds < 1) {
    // Before the first second there is nothing worth resuming; do not churn the map.
    return
  }
  all[key] = {
    t: Math.floor(seconds),
    ...(Number.isFinite(duration) && duration ? { d: Math.floor(duration) } : {}),
    ts: Date.now(),
  }
  writeAll(all)
}

/** Test seam / 'clear watch history' style maintenance */
export function clearVideoPositions(): void {
  try {
    localStorage.removeItem(STORE_KEY)
  } catch {
    // ignore
  }
}