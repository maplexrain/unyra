/*
 * This file owns matching video-summary **semantic chapters** to moments on the progress bar —
 * which chapter a hover preview falls into (the basis for showing that chapter's title below
 * the progress bar preview). Moved over unchanged from the hoverChapter derivation in
 * VideoPlayer.tsx (comments came with it). Chapter data is stored per episode source (see
 * learn/video/summarize); this file only does moment → chapter matching.
 */

import type { VideoChapter } from '../../learn/types'

/*
 * Which chapter the hovered moment falls into (chapter title below the progress bar preview):
 * startMs <= hovered moment < the next chapter's startMs (the last chapter runs to the end).
 */
export function findHoverChapter(
  chapters: VideoChapter[] | null | undefined,
  hoverTime: number | null,
): VideoChapter | null {
  return chapters && hoverTime != null && chapters.length
    ? (chapters.find((ch, i) => {
        const ms = hoverTime * 1000
        return ms >= ch.startMs && (i === chapters.length - 1 || ms < chapters[i + 1].startMs)
      }) ?? null)
    : null
}
