/**
 * Read `.uxt` plugin packages: single-file ZIPs produced by the plugin build script.
 *
 * Only production-package shape is accepted: manifest.json, main.js, cover.* at the root, plus
 * assets/**. No code inside the package is executed; the main process extracts into a temp
 * directory and only then renames it to plugins/{uuid}/.
 */
import { inflateRawSync } from 'node:zlib'
import type { PluginManifest } from '../shared/ipc'

const MAX_ENTRIES = 128
const MAX_FILE = 16 * 1024 * 1024
const MAX_TOTAL = 64 * 1024 * 1024
const COVER_RE = /^cover\.(png|jpg|jpeg|webp|svg)$/i

export interface UxtFile {
  path: string
  data: Buffer
}

export interface UxtPackage {
  manifest: PluginManifest
  files: UxtFile[]
}

function bad(message: string): never {
  throw new Error(message)
}

function safePath(raw: string): string {
  const path = raw.replace(/\\/g, '/')
  if (!path || path.includes('\u0000')) bad('插件包里有空路径')
  if (/^[a-zA-Z]:/.test(path) || path.startsWith('/')) bad('插件包路径不能是绝对路径')
  if (path.split('/').some((part) => part === '..' || part === '.' || !part)) bad('插件包路径不合法')
  if (path === 'manifest.json' || path === 'main.js' || COVER_RE.test(path) || path.startsWith('assets/')) {
    return path
  }
  bad('插件包只能包含 manifest.json、main.js、cover.* 和 assets/')
}

function findEocd(buffer: Buffer): number {
  const start = Math.max(0, buffer.length - 65_557)
  for (let i = buffer.length - 22; i >= start; i -= 1) {
    if (buffer.readUInt32LE(i) === 0x06054b50) return i
  }
  return -1
}

/** Parse the ZIP; do not write to disk. */
export function readUxt(buffer: Buffer): UxtPackage {
  if (buffer.length < 22) bad('插件包太小')
  const eocd = findEocd(buffer)
  if (eocd < 0) bad('不是有效的 .uxt（找不到 ZIP 目录）')
  const count = buffer.readUInt16LE(eocd + 10)
  const dirOffset = buffer.readUInt32LE(eocd + 16)
  if (count > MAX_ENTRIES) bad('插件包文件太多')
  if (dirOffset >= buffer.length) bad('插件包目录偏移不合法')

  const files: UxtFile[] = []
  const seen = new Set<string>()
  let total = 0
  let manifestRaw = ''
  let cursor = dirOffset

  for (let i = 0; i < count; i += 1) {
    if (cursor + 46 > buffer.length || buffer.readUInt32LE(cursor) !== 0x02014b50) {
      bad('插件包目录损坏')
    }
    const method = buffer.readUInt16LE(cursor + 10)
    const compressed = buffer.readUInt32LE(cursor + 20)
    const uncompressed = buffer.readUInt32LE(cursor + 24)
    const nameLen = buffer.readUInt16LE(cursor + 28)
    const extraLen = buffer.readUInt16LE(cursor + 30)
    const commentLen = buffer.readUInt16LE(cursor + 32)
    const localOffset = buffer.readUInt32LE(cursor + 42)
    const name = buffer.toString('utf8', cursor + 46, cursor + 46 + nameLen)
    cursor += 46 + nameLen + extraLen + commentLen
    if (uncompressed > MAX_FILE) bad('插件包里有文件太大')
    total += uncompressed
    if (total > MAX_TOTAL) bad('插件包解压后太大')
    if (name.endsWith('/')) continue

    const clean = safePath(name)
    if (seen.has(clean)) bad('插件包里有重复路径')
    seen.add(clean)
    if (localOffset + 30 > buffer.length || buffer.readUInt32LE(localOffset) !== 0x04034b50) {
      bad('插件包本地文件头损坏')
    }
    const localNameLen = buffer.readUInt16LE(localOffset + 26)
    const localExtraLen = buffer.readUInt16LE(localOffset + 28)
    const dataStart = localOffset + 30 + localNameLen + localExtraLen
    if (dataStart + compressed > buffer.length) bad('插件包数据越界')
    const raw = buffer.subarray(dataStart, dataStart + compressed)
    let data: Buffer
    try {
      data = method === 8 ? inflateRawSync(raw) : method === 0 ? Buffer.from(raw) : bad('插件包使用了不支持的压缩方式')
    } catch (err) {
      bad('插件包解压失败：' + (err instanceof Error ? err.message : String(err)))
    }
    if (data.length !== uncompressed) bad('插件包文件长度不一致')
    if (clean === 'manifest.json') manifestRaw = data.toString('utf8')
    files.push({ path: clean, data })
  }

  if (!manifestRaw) bad('插件包缺少 manifest.json')
  if (!seen.has('main.js')) bad('插件包缺少 main.js')
  let manifest: PluginManifest
  try {
    manifest = JSON.parse(manifestRaw) as PluginManifest
  } catch {
    bad('插件包 manifest.json 解析失败')
  }
  if (!manifest || typeof manifest !== 'object' || Array.isArray(manifest)) bad('manifest.json 必须是一个对象')
  if (typeof manifest.main !== 'string' || manifest.main !== 'main.js') {
    bad('插件包 manifest.main 必须指向 main.js')
  }
  return { manifest, files }
}
