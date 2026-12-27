/**
 * `moji-media://file/<encodeURIComponent(absolute path)>` — read-only streaming of local video /
 * audio for `<video>` / `<audio>`.
 *
 * Why not keep using `local:readMedia` (base64 data URL): that channel caps at 200 MB and the
 * base64 copy is another third on top of the file size, so a real lesson recording either fails
 * outright ('this video cannot be read') or drags the renderer's memory with it. Media players only
 * need ranges, which is exactly what this protocol gives them (see stream-file.ts).
 *
 * Security boundary — the same ruler as `local:readMedia`: an absolute path, the suffix in the
 * shared allowlist (video / audio only), and a real file. Nothing else is reachable; there is no
 * directory listing and no write.
 */
import { protocol } from 'electron'
import path from 'node:path'
import { isStreamableMedia, MEDIA_STREAM_SCHEME, mediaStreamPathOf, streamableMediaMime } from '../shared/media-stream'
import { serveFileStream, streamNotFound } from './stream-file'

async function serve(request: Request): Promise<Response> {
  let abs = ''
  try {
    abs = mediaStreamPathOf(request.url)
  } catch {
    return streamNotFound()
  }
  if (!abs || !path.isAbsolute(abs) || !isStreamableMedia(abs)) return streamNotFound()
  return serveFileStream(abs, request.headers.get('range'), streamableMediaMime(abs))
}

export function registerMediaProtocol(): void {
  protocol.handle(MEDIA_STREAM_SCHEME, serve)
}