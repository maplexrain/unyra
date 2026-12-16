/*
 * This file owns the progress bar interaction area: drag/click seek target, hover time
 * capsule and offscreen 16:9 frame preview, buffered/played progress bars, slider handle,
 * and AI semantic segment points (video summary segments: click one to jump to that
 * segment's start, hover shows its content overview).
 * Moved verbatim from the progress bar block in VideoPlayer.tsx (styles and comments
 * untouched); the presentational component takes props per item and inline callbacks per
 * repo convention. Segment point onMouseDown must stopPropagation (sensitive area, kept
 * as-is).
 */

import type { MouseEvent as ReactMouseEvent, RefObject } from 'react'
import { formatClock } from '../../video/transcript'
import type { VideoChapter } from '../../learn/types'

export interface VideoProgressBarProps {
  /** Progress bar interaction hook: seek converts percent from its measured rectangle */
  progressBarRef: RefObject<HTMLDivElement | null>
  onMouseDown: (e: ReactMouseEvent<HTMLDivElement>) => void
  onMouseMove: (e: ReactMouseEvent<HTMLDivElement>) => void
  onMouseLeave: () => void
  hoverPercent: number | null
  hoverTime: number | null
  hoverPosPx: number
  /** Hover frame preview canvas: drawn here after the offscreen video seek completes */
  previewCanvasRef: RefObject<HTMLCanvasElement | null>
  currentPercent: number
  bufferedPercent: number
  effectiveDuration: number
  /** AI semantic segments for the current source (stored per selected source, see learn/video/summarize) */
  chapters?: VideoChapter[] | null
  /** Segment the hover has landed in (its title shows below the preview) */
  hoverChapter: VideoChapter | null
  /** Click a segment point to jump to that segment's start */
  onChapterClick: (ch: VideoChapter) => void
}

export function VideoProgressBar({
  progressBarRef,
  onMouseDown,
  onMouseMove,
  onMouseLeave,
  hoverPercent,
  hoverTime,
  hoverPosPx,
  previewCanvasRef,
  currentPercent,
  bufferedPercent,
  effectiveDuration,
  chapters,
  hoverChapter,
  onChapterClick,
}: VideoProgressBarProps) {
  return (
    <div
      ref={progressBarRef}
      onMouseDown={onMouseDown}
      onMouseMove={onMouseMove}
      onMouseLeave={onMouseLeave}
      className="group/progress relative flex h-4 w-full cursor-pointer items-center py-1.5"
    >
      {/* Progress bar hover preview overlay */}
      {hoverPercent !== null && hoverTime !== null && (
        <div
          style={{
            left: `${hoverPosPx}px`,
            transform: 'translateX(-50%)',
          }}
          className="pointer-events-none absolute bottom-5 z-40 flex flex-col items-center gap-1"
        >
          {/* Preview thumbnail box (no loading state: the previous frame stays during seek, so sliding does not flash all the way) */}
          <div className="relative h-[90px] w-[160px] overflow-hidden rounded-md border border-white/20 bg-black shadow-xl">
            <canvas
              ref={previewCanvasRef}
              width={160}
              height={90}
              className="h-full w-full object-cover"
            />
          </div>
          {/* Hover time tooltip */}
          <span className="rounded bg-black/80 px-1.5 py-0.5 font-mono text-[11px] font-medium text-white shadow backdrop-blur-xs">
            {formatClock(hoverTime * 1000)}
          </span>
          {/* Inside a segment: show that segment's title under the preview */}
          {hoverChapter && (
            <span
              title={hoverChapter.summary}
              className="max-w-[220px] truncate rounded bg-seal/90 px-1.5 py-0.5 text-[10.5px] font-medium text-white shadow"
            >
              {hoverChapter.summary}
            </span>
          )}
        </div>
      )}

      {/* Progress track background */}
      <div className="relative h-1 w-full overflow-hidden rounded-full bg-white/20 transition-all group-hover/progress:h-1.5">
        {/* Buffered progress bar */}
        <div
          style={{ width: `${Math.min(100, Math.max(0, bufferedPercent))}%` }}
          className="absolute inset-y-0 left-0 bg-white/35"
        />
        {/* Played progress bar */}
        <div
          style={{ width: `${Math.min(100, Math.max(0, currentPercent))}%` }}
          className="absolute inset-y-0 left-0 bg-seal"
        />
      </div>

      {/* Progress slider handle */}
      <div
        style={{
          left: `${Math.min(100, Math.max(0, currentPercent))}%`,
        }}
        className="absolute -ml-1.5 h-3 w-3 rounded-full bg-seal shadow transition-transform group-hover/progress:scale-125"
      />

      {/* AI semantic chapter markers: click jumps to the chapter start; hover shows its summary (native title tooltip, no layout risk) */}
      {(chapters ?? []).map((ch) => (
        <button
          key={ch.startMs}
          type="button"
          onMouseDown={(e) => e.stopPropagation()}
          onDoubleClick={(e) => e.stopPropagation()}
          onClick={() => onChapterClick(ch)}
          title={`${formatClock(ch.startMs)} · ${ch.summary}`}
          style={{
            left: `${effectiveDuration > 0 ? Math.min(100, Math.max(0, (ch.startMs / (effectiveDuration * 1000)) * 100)) : 0}%`,
          }}
          className="absolute top-1/2 z-10 h-2 w-2 -translate-x-1/2 -translate-y-1/2 cursor-pointer rounded-full border border-white/60 bg-seal shadow transition-transform hover:scale-150"
        />
      ))}
    </div>
  )
}
