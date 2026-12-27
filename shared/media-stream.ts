/**
 * Local media streaming contract (shared by the renderer and the main process).
 *
 * Why it exists: `<video src>` used to get the whole file as a base64 data URL, read through
 * `local:readMedia`. A lesson recording is easily 300–500 MB, so playback hit the 200 MB read cap
 * (or, just below it, blew up the renderer's memory with a string a third larger than the file) and
 * the bubble showed 'this video cannot be read'. Media is the one thing that must be **streamed**:
 * the player only needs the opening bytes to paint the first frame, then ranges as it seeks.
 *
 * `moji-media://file/<encodeURIComponent(absolute path)>` serves the file with Range support from
 * the main process (see electron/media-protocol.ts), the same shape as `moji-pdf://doc/<path>`.
 * The allowlist below is the security boundary: absolute path + a real file + one of these
 * suffixes, nothing else is reachable through the scheme.
 *
 * Images are deliberately **not** here: they are read as bytes and cached as data URLs (lib/docImages,
 * Images.tsx), which keeps thumbnails, lightboxes and exports on one code path. Only long media —
 * video and audio — needs a stream.
 */

/** Suffixes the local media protocol serves (video + audio only; keep messages-video in sync with VIDEO_EXT) */
export const STREAMABLE_MEDIA_EXTS: readonly string[] = [
  '.mp4',
  '.m4v',
  '.mov',
  '.webm',
  '.mkv',
  '.mp3',
  '.wav',
  '.ogg',
  '.flac',
  '.m4a',
  '.aac',
  '.opus',
]

const EXT_SET = new Set(STREAMABLE_MEDIA_EXTS)

/** Mime by suffix: the protocol must answer with a real `video/*` / `audio/*` type or the player stays black */
export const STREAMABLE_MEDIA_MIME: Readonly<Record<string, string>> = {
  '.mp4': 'video/mp4',
  '.m4v': 'video/mp4',
  '.mov': 'video/quicktime',
  '.webm': 'video/webm',
  '.mkv': 'video/x-matroska',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.ogg': 'audio/ogg',
  '.flac': 'audio/flac',
  '.m4a': 'audio/mp4',
  '.aac': 'audio/aac',
  '.opus': 'audio/opus',
}

/** Lower-cased suffix of a path or file name, including the dot ('' when there is none) */
export function mediaExtOf(pathOrName: string): string {
  const clean = pathOrName.split(/[?#]/)[0] ?? pathOrName
  const base = clean.replace(/\\/g, '/').split('/').pop() ?? ''
  const dot = base.lastIndexOf('.')
  return dot <= 0 ? '' : base.slice(dot).toLowerCase()
}

/** Whether this path / name is served through the streaming protocol */
export function isStreamableMedia(pathOrName: string): boolean {
  return EXT_SET.has(mediaExtOf(pathOrName))
}

/** Mime for a streamable path; octet-stream when the suffix is unknown (protocol only serves the allowlist) */
export function streamableMediaMime(pathOrName: string): string {
  return STREAMABLE_MEDIA_MIME[mediaExtOf(pathOrName)] ?? 'application/octet-stream'
}

/** Scheme host: `moji-media://file/<encoded absolute path>` */
export const MEDIA_STREAM_SCHEME = 'moji-media'
const MEDIA_STREAM_HOST = 'file'

/**
 * Absolute path → streaming URL. The path is URI-encoded whole (a Windows `C:\x\y.mp4` becomes
 * one opaque segment), so no separator or drive colon can be reinterpreted as URL structure.
 */
export function mediaStreamUrl(absPath: string): string {
  return `${MEDIA_STREAM_SCHEME}://${MEDIA_STREAM_HOST}/${encodeURIComponent(absPath)}`
}

/** Streaming URL → absolute path ('' when the URL is not one of ours / is malformed) */
export function mediaStreamPathOf(rawUrl: string): string {
  const m = new RegExp(`^${MEDIA_STREAM_SCHEME}://${MEDIA_STREAM_HOST}/(.+)$`, 'i').exec(rawUrl.trim())
  if (!m) return ''
  try {
    return decodeURIComponent(m[1] ?? '')
  } catch {
    return ''
  }
}