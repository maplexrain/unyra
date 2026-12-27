/**
 * Watch-position bookkeeping for one `<video>` element.
 *
 * Feed preview and preview window both use this: playback writes the position every three seconds
 * while it runs, and a pause / seek / unmount flushes it immediately (a clip scrolled away mid-way
 * must not lose the last two seconds). The storage rules — whole seconds, forget the tail, 200
 * entries — live in videoPlayback.
 */
import { useEffect } from 'react'
import type { RefObject } from 'react'
import { rememberVideoPosition } from './videoPlayback'

/** Watch position is written on this cadence while the clip plays */
export const PROGRESS_WRITE_MS = 3000

export function useVideoProgress(
  videoRef: RefObject<HTMLVideoElement | null>,
  key: string | null,
  src: string | null,
): void {
  useEffect(() => {
    const video = videoRef.current
    if (!video || !src || !key) return
    let lastWrite = 0
    const save = (force: boolean) => {
      if (!Number.isFinite(video.currentTime) || video.currentTime <= 0) return
      const now = Date.now()
      if (!force && now - lastWrite < PROGRESS_WRITE_MS) return
      lastWrite = now
      rememberVideoPosition(key, video.currentTime, Number.isFinite(video.duration) ? video.duration : undefined)
    }
    const timer = window.setInterval(() => {
      if (!video.paused) save(false)
    }, PROGRESS_WRITE_MS)
    const onSeeked = () => save(true)
    const onPause = () => save(true)
    video.addEventListener('seeked', onSeeked)
    video.addEventListener('pause', onPause)
    return () => {
      window.clearInterval(timer)
      video.removeEventListener('seeked', onSeeked)
      video.removeEventListener('pause', onPause)
      save(true)
    }
  }, [videoRef, src, key])
}