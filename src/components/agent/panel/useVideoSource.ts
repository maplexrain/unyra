/**
 * Turn a `MessageFile` that looks like a video into something `<video src>` can open.
 *
 * Two sources, one shape:
 * - Desktop app: a `moji-media://` stream URL. Not a single byte is read on this side — a lesson
 *   recording is hundreds of MB and the main process answers Range requests (shared/media-stream).
 * - Plain browser (no custom scheme): read the file into a data URL, capped at 200 MB.
 *
 * A `rel` path can only be resolved once the data root is known, which happens asynchronously at
 * boot: an unresolvable rel retries for ~2 s instead of locking the clip into "cannot read" on the
 * first frame after launch.
 */
import { useEffect, useState } from 'react'
import type { MessageFile } from '../../../agent/types'
import { readLocalMediaFile } from '../../../lib/localFiles'
import { isElectron } from '../../../lib/native'
import { userAbsPath } from '../../../lib/storage'
import { isStreamableMedia, mediaStreamUrl } from '../../../../shared/media-stream'
import { videoRefOf } from './messageMediaLayout'

/** Absolute path of a bubble video, or null when the attachment carries no usable path */
export function videoAbsPath(file: MessageFile): string | null {
  const ref = videoRefOf(file)
  if (!ref) return null
  return ref.kind === 'absolute' ? ref.value : userAbsPath(ref.value)
}

export function useVideoSource(file: MessageFile): {
  src: string | null
  failed: boolean
  /** The media element reported an error: fall back from the stream to the data URL, then give up */
  noteError: () => void
} {
  const path = videoAbsPath(file)
  const [attempt, setAttempt] = useState(0)
  const [dataSrc, setDataSrc] = useState<string | null>(null)
  const [failedFor, setFailedFor] = useState<string | null>(null)
  /** The player refused the stream URL: drop it and let the data-URL path have a go */
  const [streamBroken, setStreamBroken] = useState(false)
  const streamSrc = !streamBroken && path && isElectron() && isStreamableMedia(path) ? mediaStreamUrl(path) : null

  useEffect(() => {
    if (path || !file.rel || attempt >= 12) return
    const timer = setTimeout(() => setAttempt((n) => n + 1), 150)
    return () => clearTimeout(timer)
  }, [path, file.rel, attempt])

  useEffect(() => {
    // Streamed in the desktop app: nothing to read, the player pulls ranges itself.
    if (!path || streamSrc) return
    let alive = true
    void readLocalMediaFile(path).then((r) => {
      if (!alive) return
      if (r.ok && r.dataUrl) setDataSrc(r.dataUrl)
      else setFailedFor(path)
    })
    return () => {
      alive = false
    }
  }, [path, streamSrc])

  const noteError = () => {
    if (streamSrc) {
      setStreamBroken(true)
      return
    }
    if (path) setFailedFor(path)
  }

  return { src: streamSrc ?? dataSrc, failed: !path || failedFor === path, noteError }
}