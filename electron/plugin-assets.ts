/**
 * Read-only resource protocol for `unyra-plugin://{uuid}/assets/...`.
 *
 * When the plugin config page needs its own cover, icon, or audio sample, call
 * `unyra.asset('logo.png')` to get this URL. The protocol exposes only files under that plugin's
 * `assets/` directory: the directory name must be a uuid, `..` must not appear in the path, and
 * other plugins' directories are unreachable.
 */
import { protocol } from 'electron'
import { createReadStream } from 'node:fs'
import fsp from 'node:fs/promises'
import path from 'node:path'
import { Readable } from 'node:stream'
import { pluginDirOf } from './plugins'

const MIME: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.ogg': 'audio/ogg',
  '.m4a': 'audio/mp4',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
  '.json': 'application/json',
  '.txt': 'text/plain; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
}

const missing = (): Response => new Response('Not found', { status: 404 })

function resolveAsset(id: string, pathname: string): string | null {
  const dir = pluginDirOf(id)
  if (!dir) return null
  let parts: string[]
  try {
    parts = pathname
      .split('/')
      .filter(Boolean)
      .map((part) => decodeURIComponent(part))
  } catch {
    return null
  }
  if (parts[0] !== 'assets' || parts.length < 2) return null
  const assetRoot = path.resolve(dir, 'assets')
  const full = path.resolve(assetRoot, ...parts.slice(1))
  if (full !== assetRoot && !full.startsWith(assetRoot + path.sep)) return null
  return full
}

async function serve(request: Request): Promise<Response> {
  let url: URL
  try {
    url = new URL(request.url)
  } catch {
    return missing()
  }
  const full = resolveAsset(url.hostname, url.pathname)
  if (!full) return missing()
  try {
    const stat = await fsp.stat(full)
    if (!stat.isFile()) return missing()
    // Stream the response: assets/ may hold audio/video samples; do not read the whole file into memory
    const body = Readable.toWeb(createReadStream(full)) as unknown as ReadableStream
    return new Response(body, {
      headers: {
        'content-type': MIME[path.extname(full).toLowerCase()] ?? 'application/octet-stream',
        'cache-control': 'no-cache',
        'access-control-allow-origin': '*',
      },
    })
  } catch {
    return missing()
  }
}

export function registerPluginAssetProtocol(): void {
  protocol.handle('unyra-plugin', serve)
}
