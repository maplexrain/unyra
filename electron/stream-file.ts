/**
 * Range-capable file serving for custom protocols (shared by `moji-pdf://` and `moji-media://`).
 *
 * Both protocols answer with a `Response` built from a read stream instead of a buffer: a 400 MB
 * lesson recording must never sit in the main process memory just to be handed to `<video>`.
 * Reply 206 when a Range is present — that is how the player paints the first frame, seeks and
 * resumes without downloading everything.
 *
 * Callers own the security boundary (which paths are reachable); this module only serves one
 * already-validated absolute path.
 */
import { createReadStream } from 'node:fs'
import fsp from 'node:fs/promises'
import { Readable } from 'node:stream'

const notFound = (): Response => new Response('Not found', { status: 404 })

export async function serveFileStream(
  full: string,
  rangeHeader: string | null,
  contentType: string,
): Promise<Response> {
  let stat: Awaited<ReturnType<typeof fsp.stat>>
  try {
    stat = await fsp.stat(full)
  } catch {
    return notFound()
  }
  if (!stat.isFile()) return notFound()
  const size = stat.size
  const m = rangeHeader ? /^bytes=(\d*)-(\d*)$/.exec(rangeHeader.trim()) : null
  // Multi-part Range (comma-separated) is not handled: return the whole file; semantics remain correct
  if (m && (m[1] || m[2])) {
    const start = m[1] ? Number(m[1]) : Math.max(0, size - Number(m[2]))
    const end = m[1] && m[2] ? Math.min(Number(m[2]), size - 1) : size - 1
    if (!Number.isFinite(start) || !Number.isFinite(end) || start > end || start >= size) {
      return new Response(null, { status: 416, headers: { 'content-range': `bytes */${size}` } })
    }
    return new Response(Readable.toWeb(createReadStream(full, { start, end })) as unknown as ReadableStream, {
      status: 206,
      headers: {
        'content-type': contentType,
        'content-length': String(end - start + 1),
        'content-range': `bytes ${start}-${end}/${size}`,
        'accept-ranges': 'bytes',
        'cache-control': 'no-cache',
        'access-control-allow-origin': '*',
      },
    })
  }
  return new Response(Readable.toWeb(createReadStream(full)) as unknown as ReadableStream, {
    headers: {
      'content-type': contentType,
      'content-length': String(size),
      'accept-ranges': 'bytes',
      'cache-control': 'no-cache',
      'access-control-allow-origin': '*',
    },
  })
}

export { notFound as streamNotFound }