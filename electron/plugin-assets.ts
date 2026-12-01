/**
 * `unyra-plugin://{uuid}/assets/...` 只读资源协议。
 *
 * 插件配置页要用自己的封面、图标、音频样例时，写 `unyra.asset('logo.png')`
 * 拿到这个地址。协议只暴露该插件目录下 `assets/` 里的文件：
 * 目录名必须是 uuid，路径里不准出现 `..`，别的插件目录一律碰不到。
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
    // 流式返回：assets/ 里可能放音视频样例，不整份读进内存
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
