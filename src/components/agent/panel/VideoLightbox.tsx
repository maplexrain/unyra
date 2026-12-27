/**
 * Video preview window — the photo lightbox, for a clip.
 *
 * The bubble never grows and never plays: a recording is unreadable at bubble width anyway, so a
 * click opens the same mask the images use and hands the native controls back. This window is the
 * one place a clip plays, and it starts on its own — with sound, because the click that opened it
 * is the gesture — from the second the still frame behind the mask was showing. The watch position
 * keeps being written, so that frame is already in the right place when the window closes.
 *
 * Clicks on the stage do not close: the video's own controls live there. The mask and Esc do.
 */
import { useRef } from 'react'
import type { MessageFile } from '../../../agent/types'
import { formatBytes } from '../../../learn/images'
import { t } from '../../../i18n'
import { LightboxFrame } from './Images'
import { useVideoProgress } from './useVideoProgress'
import { useVideoSource } from './useVideoSource'
import { savedVideoPosition, videoProgressKey } from './videoPlayback'

export function VideoLightbox({
  file,
  startAt = 0,
  onClose,
}: {
  file: MessageFile
  /** Where the feed preview had got to, so opening does not jump back to the beginning */
  startAt?: number
  onClose: () => void
}) {
  const { src, failed, noteError } = useVideoSource(file)
  const videoRef = useRef<HTMLVideoElement | null>(null)
  const key = videoProgressKey(file)
  useVideoProgress(videoRef, key, src)

  const onLoadedMetadata = () => {
    const video = videoRef.current
    if (!video) return
    // The preview's live position wins; otherwise the stored one (a window opened from a tile
    // that had not loaded yet still lands where the reader stopped last time).
    const resume = startAt > 0.5 ? startAt : savedVideoPosition(key)
    if (resume > 0.5 && Number.isFinite(video.duration) && resume < video.duration - 3) {
      try {
        video.currentTime = resume
      } catch {
        // Seek before the buffer is ready: the browser keeps position 0, nothing to do.
      }
    }
    if (typeof video.play === 'function') {
      try {
        const started = video.play()
        if (started && typeof started.catch === 'function') {
          void started.catch(() => {
            // Autoplay refusal is not an error: the controls are right there.
          })
        }
      } catch {
        // Shells that do not implement playback: the window still shows the frame.
      }
    }
  }

  return (
    <LightboxFrame kind="video" name={file.name} detail={formatBytes(file.bytes)} onClose={onClose}>
      {src ? (
        <video
          ref={videoRef}
          src={src}
          data-video-lightbox=""
          controls
          autoPlay
          playsInline
          preload="metadata"
          onLoadedMetadata={onLoadedMetadata}
          onError={noteError}
          onClick={(e) => e.stopPropagation()}
          className="max-h-[80vh] max-w-[90vw] rounded-xl border border-line bg-black object-contain shadow-[0_24px_64px_rgba(0,0,0,0.45)]"
        />
      ) : (
        <div className="flex h-[32vh] w-[56vw] max-w-[520px] flex-col items-center justify-center gap-1.5 rounded-xl border border-line bg-card px-6 text-center">
          {failed ? null : <span className="h-4 w-4 animate-pulse rounded-full bg-ink/15" />}
          <span className="text-[12px] text-ink-soft">
            {failed ? t('This video cannot be read in the browser') : t('Loading video…')}
          </span>
          {failed ? <span className="max-w-full truncate text-[10.5px] text-ink-faint">{file.name}</span> : null}
        </div>
      )}
    </LightboxFrame>
  )
}