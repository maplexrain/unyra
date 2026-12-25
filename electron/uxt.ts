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
  if (!path || path.includes('\u0000')) bad('Empty path in the plugin package')
  if (/^[a-zA-Z]:/.test(path) || path.startsWith('/')) bad('Plugin package paths must be relative')
  if (path.split('/').some((part) => part === '..' || part === '.' || !part)) bad('Invalid plugin package path')
  if (path === 'manifest.json' || path === 'main.js' || COVER_RE.test(path) || path.startsWith('assets/')) {
    return path
  }
  bad('The plugin package may only contain manifest.json, main.js, cover.* and assets/')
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
  if (buffer.length < 22) bad('Plugin package is too small')
  const eocd = findEocd(buffer)
  if (eocd < 0) bad('Not a valid .uxt file (ZIP central directory not found)')
  const count = buffer.readUInt16LE(eocd + 10)
  const dirOffset = buffer.readUInt32LE(eocd + 16)
  if (count > MAX_ENTRIES) bad('Too many files in the plugin package')
  if (dirOffset >= buffer.length) bad('Invalid plugin package directory offset')

  const files: UxtFile[] = []
  const seen = new Set<string>()
  let total = 0
  let manifestRaw = ''
  let cursor = dirOffset

  for (let i = 0; i < count; i += 1) {
    if (cursor + 46 > buffer.length || buffer.readUInt32LE(cursor) !== 0x02014b50) {
      bad('Plugin package directory is corrupted')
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
    if (uncompressed > MAX_FILE) bad('A file in the plugin package is too large')
    total += uncompressed
    if (total > MAX_TOTAL) bad('Extracted plugin package is too large')
    if (name.endsWith('/')) continue

    const clean = safePath(name)
    if (seen.has(clean)) bad('Duplicate path in the plugin package')
    seen.add(clean)
    if (localOffset + 30 > buffer.length || buffer.readUInt32LE(localOffset) !== 0x04034b50) {
      bad('Plugin package local file header is corrupted')
    }
    const localNameLen = buffer.readUInt16LE(localOffset + 26)
    const localExtraLen = buffer.readUInt16LE(localOffset + 28)
    const dataStart = localOffset + 30 + localNameLen + localExtraLen
    if (dataStart + compressed > buffer.length) bad('Plugin package data is out of bounds')
    const raw = buffer.subarray(dataStart, dataStart + compressed)
    let data: Buffer
    try {
      data = method === 8 ? inflateRawSync(raw) : method === 0 ? Buffer.from(raw) : bad('Unsupported compression method in the plugin package')
    } catch (err) {
      bad('Failed to extract the plugin package: ' + (err instanceof Error ? err.message : String(err)))
    }
    if (data.length !== uncompressed) bad('Plugin package file length does not match')
    if (clean === 'manifest.json') manifestRaw = data.toString('utf8')
    files.push({ path: clean, data })
  }

  if (!manifestRaw) bad('The plugin package is missing manifest.json')
  if (!seen.has('main.js')) bad('The plugin package is missing main.js')
  let manifest: PluginManifest
  try {
    manifest = JSON.parse(manifestRaw) as PluginManifest
  } catch {
    bad('Failed to parse the plugin package manifest.json')
  }
  if (!manifest || typeof manifest !== 'object' || Array.isArray(manifest)) bad('manifest.json must be an object')
  if (typeof manifest.main !== 'string' || manifest.main !== 'main.js') {
    bad('The plugin package manifest.main must point to main.js')
  }
  return { manifest, files }
}
