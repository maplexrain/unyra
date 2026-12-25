/**
 * Disk cache for announcement images (main-process side).
 *
 * Why cache announcement images:
 * Images in announcements come from external image hosts or GitHub Pages (e.g.
 * https://maplexrain.github.io/unyra-notice/images/...); over a domestic or weak network, loading
 * them over the network every time easily times out, breaks, or fails to load at all.
 *
 * Cache policy:
 * 1. Stored in the notice-image-cache/ subdirectory of the user data directory (same source as
 *    global.yaml; machine-bound, shared across users).
 * 2. File name is the SHA-256 hash of the URL.
 * 3. Stored content is JSON { url, dataUrl, at }.
 * 4. Keep the most recent 60 entries; evict by last-modified time beyond that, to keep disk usage
 *    bounded.
 */
import fsp from 'node:fs/promises'
import path from 'node:path'
import crypto from 'node:crypto'
import { getUserDataDir } from './userData'

const CACHE_DIR_NAME = 'notice-image-cache'
const MAX_CACHED_FILES = 60

export function getNoticeImageCacheDir(): string {
  return path.join(getUserDataDir(), CACHE_DIR_NAME)
}

export function hashNoticeImageUrl(url: string): string {
  return crypto.createHash('sha256').update(url.trim()).digest('hex')
}

export async function getCachedNoticeImage(rawUrl: unknown): Promise<string | null> {
  if (typeof rawUrl !== 'string' || !rawUrl.trim()) return null
  const url = rawUrl.trim()
  const hash = hashNoticeImageUrl(url)
  const filePath = path.join(getNoticeImageCacheDir(), `${hash}.json`)
  try {
    const text = await fsp.readFile(filePath, 'utf-8')
    const parsed = JSON.parse(text) as { url?: string; dataUrl?: string }
    if (parsed && typeof parsed.dataUrl === 'string' && parsed.dataUrl.startsWith('data:')) {
      return parsed.dataUrl
    }
  } catch {
    // File missing or corrupted
  }
  return null
}

export async function saveCachedNoticeImage(rawUrl: unknown, rawDataUrl: unknown): Promise<boolean> {
  if (typeof rawUrl !== 'string' || !rawUrl.trim()) return false
  if (typeof rawDataUrl !== 'string' || !rawDataUrl.startsWith('data:')) return false
  const url = rawUrl.trim()
  const dataUrl = rawDataUrl.trim()
  const hash = hashNoticeImageUrl(url)
  const dir = getNoticeImageCacheDir()
  const filePath = path.join(dir, `${hash}.json`)

  try {
    await fsp.mkdir(dir, { recursive: true })
    const payload = JSON.stringify({ url, dataUrl, at: Date.now() })
    await fsp.writeFile(filePath, payload, 'utf-8')
    void pruneNoticeCacheDir(dir).catch(() => {})
    return true
  } catch (err) {
    console.warn('[notice-cache] Failed to write announcement image cache:', err)
    return false
  }
}

export async function clearNoticeImageCache(): Promise<boolean> {
  const dir = getNoticeImageCacheDir()
  try {
    await fsp.rm(dir, { recursive: true, force: true })
    return true
  } catch {
    return false
  }
}

async function pruneNoticeCacheDir(dir: string): Promise<void> {
  try {
    const files = await fsp.readdir(dir)
    if (files.length <= MAX_CACHED_FILES) return
    const fileStats = await Promise.all(
      files
        .filter((f) => f.endsWith('.json'))
        .map(async (f) => {
          const full = path.join(dir, f)
          const stat = await fsp.stat(full).catch(() => null)
          return { full, mtime: stat?.mtimeMs ?? 0 }
        }),
    )
    fileStats.sort((a, b) => a.mtime - b.mtime)
    const toRemove = fileStats.slice(0, fileStats.length - MAX_CACHED_FILES)
    for (const item of toRemove) {
      await fsp.unlink(item.full).catch(() => {})
    }
  } catch {
    // Ignore cleanup failures
  }
}
