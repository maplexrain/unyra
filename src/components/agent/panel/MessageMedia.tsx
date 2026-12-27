/**
 * Image / video grid at the inner bottom of a bubble (Telegram-style layout).
 *
 * - Image bytes are read by reference (useImageUrl; same cache and skeleton as the private
 *   chat bubble). Clicking one opens the photo lightbox.
 * - Video bytes are **streamed**: `<video src>` points at `moji-media://` and the main process
 *   answers with Range responses (a recording is hundreds of MB; see shared/media-stream).
 * - A video in the flow is a still, not a player: it shows the first frame (or the second the
 *   reader stopped at last time) with a hairline progress bar. It only moves under the pointer —
 *   hovering plays it muted, leaving stops it (a glance, not a watch). Clicking opens the preview
 *   window (VideoLightbox), which is where playback with sound lives. The bubble never grows.
 * - Up to 9 items; 1/2/3/4 items each have a dedicated layout, 5+ use an equal 3-column
 *   grid (see messageMedia's mediaGridSpec).
 */
import { useEffect, useRef, useState } from 'react'
import type { MessageFile, MessageImage } from '../../../agent/types'
import { formatBytes } from '../../../learn/images'
import { t } from '../../../i18n'
import { ImageLightbox, ThumbPlaceholder, useImageUrl } from './Images'
import { VideoLightbox } from './VideoLightbox'
import { useVideoSource } from './useVideoSource'
import { clampVideoRatio, isVideoFile, MAX_MEDIA, mediaGridSpec } from './messageMediaLayout'
import { savedVideoPosition, videoProgressKey } from './videoPlayback'

export function MessageMediaGrid({
  images = [],
  files = [],
}: {
  images?: MessageImage[]
  files?: MessageFile[]
}) {
  const videos = files.filter((f) => isVideoFile(f)).slice(0, MAX_MEDIA)
  const pics = images.slice(0, Math.max(0, MAX_MEDIA - videos.length))
  const [preview, setPreview] = useState<MessageImage | null>(null)
  /** The clip opened in the preview window, plus the position the feed preview had reached */
  const [clip, setClip] = useState<{ file: MessageFile; at: number } | null>(null)
  if (!pics.length && !videos.length) return null

  const total = pics.length + videos.length
  const spec = mediaGridSpec(total)
  const gridCls = spec.cols === 1 ? 'grid-cols-1' : spec.cols === 2 ? 'grid-cols-2' : 'grid-cols-3'
  const single = total === 1

  return (
    <>
      <div className={'mt-2 grid gap-1 overflow-hidden ' + gridCls}>
        {pics.map((img, i) => (
          <button
            key={img.id || `img-${i}`}
            type="button"
            onClick={() => setPreview(img)}
            title={`${img.name} · ${formatBytes(img.bytes)}`}
            className={
              'group/media relative min-w-0 overflow-hidden rounded-lg border border-line/60 bg-paper transition hover:border-seal/45 ' +
              (single ? 'aspect-[4/3] max-h-[320px]' : spec.firstWide && i === 0 ? 'col-span-2 aspect-[2/1]' : 'aspect-square')
            }
          >
            <MediaImage image={img} />
          </button>
        ))}
        {videos.map((file, i) => (
          <VideoTile
            key={file.rel || file.path || file.name + i}
            file={file}
            single={single}
            wide={!single && spec.firstWide && i === 0 && !pics.length}
            // The window is the only place playback happens; closing it re-lands the frame.
            previewOpen={Boolean(clip)}
            onOpen={(at) => setClip({ file, at })}
          />
        ))}
      </div>
      {preview ? <ImageLightbox image={preview} onClose={() => setPreview(null)} /> : null}
      {clip ? <VideoLightbox file={clip.file} startAt={clip.at} onClose={() => setClip(null)} /> : null}
    </>
  )
}

function MediaImage({ image }: { image: MessageImage }) {
  const url = useImageUrl(image)
  if (!url) return <ThumbPlaceholder className="h-full w-full" />
  return (
    <img
      src={url}
      alt={image.name}
      className="h-full w-full object-cover transition duration-200 group-hover/media:scale-[1.02]"
      draggable={false}
    />
  )
}

/**
 * Land the still on the second the reader stopped at last time — or where the preview window was
 * closed. Returns the bar ratio when it actually seeked, null when there is nothing to do (no
 * duration yet, no memory, or already there).
 */
function landOnRemembered(video: HTMLVideoElement, key: string): number | null {
  const saved = savedVideoPosition(key)
  if (!Number.isFinite(video.duration) || video.duration <= 0) return null
  if (!(saved > 1 && saved < video.duration - 3)) return null
  if (Math.abs(video.currentTime - saved) <= 1.5) return null
  try {
    video.currentTime = saved
  } catch {
    // Seek refused before the buffer is ready: the first frame stays, nothing to do.
    return null
  }
  return saved / video.duration
}

/**
 * One video in a bubble.
 *
 * Read path: `rel` → userAbsPath → `moji-media://` (streamed, Range). Plain-browser mode has no
 * custom schemes, so it falls back to the data URL and its 200 MB cap (useVideoSource).
 *
 * In the flow it is a still: the first frame (or the second the reader stopped at last time) plus
 * a hairline progress bar. It never starts by itself — nine clips in a feed doing that is noise —
 * but it does move under the pointer: hovering plays it muted, leaving stops it. Clicking opens the
 * preview window, which is the only place it plays with sound; the tile itself never changes size.
 */
function VideoTile({
  file,
  single,
  wide,
  previewOpen,
  onOpen,
}: {
  file: MessageFile
  single: boolean
  wide: boolean
  /** The preview window is open: do not chase its position while it owns the clip */
  previewOpen: boolean
  onOpen: (at: number) => void
}) {
  const { src, failed, noteError } = useVideoSource(file)
  const key = videoProgressKey(file)
  const videoRef = useRef<HTMLVideoElement | null>(null)
  const [ratio, setRatio] = useState<number | null>(null)
  const [progress, setProgress] = useState(0)

  /** Back from the preview window: re-land the frame where it was closed, bar included */
  useEffect(() => {
    const video = videoRef.current
    if (!video || !src) return
    // The window owns the clip while it is open: do not keep a muted copy running behind the mask.
    if (previewOpen) {
      video.pause()
      return
    }
    const land = landOnRemembered(video, key)
    if (land !== null) setProgress(land)
  }, [previewOpen, src, key])

  /** Pointer over the still = a glance: muted playback. Off = stop right there. */
  const onHoverStart = () => {
    const video = videoRef.current
    if (!video || previewOpen || typeof video.play !== 'function') return
    video.muted = true
    try {
      const started = video.play()
      if (started && typeof started.catch === 'function') {
        void started.catch(() => {
          // Autoplay refusal: the still stays a still, nothing to report.
        })
      }
    } catch {
      // Shells without media playback: the tile still renders.
    }
  }

  const onHoverEnd = () => {
    videoRef.current?.pause()
  }

  const onLoadedMetadata = () => {
    const video = videoRef.current
    if (!video) return
    if (single) setRatio(clampVideoRatio(video.videoWidth, video.videoHeight))
    const land = landOnRemembered(video, key)
    if (land !== null) setProgress(land)
  }

  const seekTo = (clientX: number, el: HTMLElement) => {
    const video = videoRef.current
    if (!video || !Number.isFinite(video.duration) || video.duration <= 0) return
    const rect = el.getBoundingClientRect()
    const ratio = Math.min(1, Math.max(0, (clientX - rect.left) / Math.max(1, rect.width)))
    video.currentTime = ratio * video.duration
    setProgress(ratio)
  }

  const boxCls = single ? 'aspect-[16/9] max-h-[320px]' : wide ? 'col-span-2 aspect-[2/1]' : 'aspect-square'

  return (
    <div
      data-video-tile=""
      onMouseEnter={onHoverStart}
      onMouseLeave={onHoverEnd}
      onClick={() => {
        if (src) onOpen(videoRef.current?.currentTime ?? 0)
      }}
      className={
        'group/video relative min-w-0 overflow-hidden rounded-lg border border-line/60 bg-ink/90 cursor-pointer ' + boxCls
      }
      // A lone clip sets its own frame once metadata arrives; grid tiles stay uniform.
      style={single && ratio ? { aspectRatio: String(ratio), maxHeight: 320 } : undefined}
    >
      {src ? (
        <video
          ref={videoRef}
          src={src}
          muted
          playsInline
          preload="metadata"
          onLoadedMetadata={onLoadedMetadata}
          onTimeUpdate={(e) => {
            const video = e.currentTarget
            if (!Number.isFinite(video.duration) || video.duration <= 0) return
            setProgress(video.currentTime / video.duration)
          }}
          onSeeked={(e) => {
            const video = e.currentTarget
            if (Number.isFinite(video.duration) && video.duration > 0) setProgress(video.currentTime / video.duration)
          }}
          onError={noteError}
          className={'h-full w-full bg-black ' + (single ? 'object-contain' : 'object-cover')}
        />
      ) : (
        <div className="flex h-full w-full flex-col items-center justify-center gap-1.5 px-2 text-center text-paper">
          {failed ? (
            <span className="text-[10.5px] text-paper/70">{file.name}</span>
          ) : (
            <span className="h-4 w-4 animate-pulse rounded-full bg-paper/35" />
          )}
          <span className="text-[9.5px] text-paper/50">
            {failed ? t('This video cannot be read in the browser') : t('Loading video…')}
          </span>
        </div>
      )}

      {/* The only chrome: a hairline progress bar pinned to the bottom edge */}
      {src ? (
        <div
          role="progressbar"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={Math.round(progress * 100)}
          data-video-progress=""
          onClick={(e) => {
            e.stopPropagation()
            seekTo(e.clientX, e.currentTarget)
          }}
          className="absolute inset-x-0 bottom-0 h-[3px] cursor-pointer bg-paper/25 transition-[height] hover:h-1"
        >
          <div
            className="h-full bg-paper/90"
            style={{ width: `${Math.min(100, Math.max(0, progress * 100))}%` }}
          />
        </div>
      ) : null}
    </div>
  )
}