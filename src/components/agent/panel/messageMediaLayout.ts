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

const VIDEO_EXT = /\.(mp4|m4v|mov|webm|ogv|ogg|avi|mkv)$/i

export function isVideoFileName(name: string): boolean {
  return VIDEO_EXT.test(name.trim())
}

export function isVideoFile(file: MessageFile): boolean {
  return isVideoFileName(file.name)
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
