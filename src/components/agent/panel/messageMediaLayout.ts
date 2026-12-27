/**
 * The 'media / file' boundary and grid layout for message attachments.
 *
 * Images and videos are visible content, laid at the inner bottom of the bubble; other
 * files are just 'an item', hung below the outside of the bubble (see ChannelAttachments).
 * Pure computation here; the component is in MessageMedia.tsx.
 */
import type { MessageFile } from '../../../agent/types'

/** Up to nine media items shown per message (3×3, same cap as the composer attachments) */
export const MAX_MEDIA = 9

/**
 * Suffixes that go into the in-bubble player.
 *
 * Two gates must agree before a file may pretend to be a video here:
 * 1. the main process can read the bytes (`local:readMedia` → LOCAL_MEDIA_EXTS in
 *    electron/storage/local.ts), and
 * 2. Chromium can actually decode the container/codec (<video> with no plugin).
 *
 * `.avi` / `.ogv` / `.ogg` pass neither: Chromium dropped Theora and never shipped AVI, so
 * they would have rendered as a black tile claiming 'this video cannot be read in the
 * browser'. They are ordinary files — listed under the bubble, opened with the system app.
 */
const VIDEO_EXT = /\.(mp4|m4v|mov|webm|mkv)$/i

export function isVideoFileName(name: string): boolean {
  return VIDEO_EXT.test(name.trim())
}

export function isVideoFile(file: MessageFile): boolean {
  return isVideoFileName(file.name)
}

/**
 * Where the bytes of a message file live, in the form `MediaVideo` can resolve: `rel` is
 * user-relative (needs userAbsPath), a bare `path` is already absolute. `@files/…` style
 * aliases are not usable browser-side, so they are treated as 'no path'.
 */
export function videoRefOf(file: MessageFile): { kind: 'userRel' | 'absolute'; value: string } | null {
  const rel = file.rel?.trim()
  if (rel && !rel.startsWith('@')) return { kind: 'userRel', value: rel }
  const abs = file.path?.trim()
  if (abs && !abs.startsWith('@')) return { kind: 'absolute', value: abs }
  return null
}

/**
 * Grid spec: column count and the special row-span for the first three.
 *
 * Following Telegram: 1 full width; 2 side by side; 3 first on a full row, two below side
 * by side; 4 in 2×2; 5+ always equal three columns. This fills five and nine alike,
 * leaving no empty half row.
 */
export function mediaGridSpec(count: number): {
  cols: 1 | 2 | 3
  /** Whether the first item spans the whole row (used with 3) */
  firstWide: boolean
} {
  if (count <= 1) return { cols: 1, firstWide: false }
  if (count === 2) return { cols: 2, firstWide: false }
  if (count === 3) return { cols: 2, firstWide: true }
  if (count === 4) return { cols: 2, firstWide: false }
  return { cols: 3, firstWide: false }
}

/** A single video is framed by its own shape, clamped so a 9:16 clip or a 2.35:1 film still fits the bubble */
export function clampVideoRatio(width: number, height: number): number | null {
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) return null
  return Math.min(2.4, Math.max(9 / 16, width / height))
}