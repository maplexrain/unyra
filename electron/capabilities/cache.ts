/**
 * Local disk cache for capability results (one KV directory shared by OCR page text, TTS audio, and
 * STT segments).
 *
 * Why it must exist: once TTS, STT, and OCR go through DeepSeek they are all **pay-per-use**
 * capabilities — re-recognizing the same PDF page or re-synthesizing the same passage spends the
 * user's money. The cache key is assembled by the renderer (capability + engine fingerprint +
 * content fingerprint; see src/lib/capsCache); this layer only handles "directory + JSON file"
 * storage and does not know what is inside.
 *
 * Three deliberate design choices:
 * - **No electron/ import**: the root directory is passed in by the caller (the IPC registration
 *   side uses the userData directory; the WebUI server route uses its own data directory), so this
 *   file can be shared by both.
 * - The key is used directly as the file name: what the caller passes is already a sha256 hex
 *   (hashKey), so there is no path-injection surface.
 * - Capacity guard: a TTS clip is hundreds of KB, and repeated synthesis can bloat the directory
 *   out of sight. Every N writes, check the total size; over the limit, evict oldest by mtime until
 *   back under the cap.
 */

import fsp from 'node:fs/promises'
import crypto from 'node:crypto'
import path from 'node:path'

/** Capacity cap for the cache directory: 256 MB is enough for a few thousand pages of OCR text plus a few hundred audio clips */
const MAX_TOTAL_BYTES = 256 * 1024 * 1024
/** How many writes between capacity checks (statting the whole directory is not cheap; not worth doing every time) */
const SWEEP_EVERY = 64

/** Cache key: stable sha256. Part order carries semantics (capability first, content fingerprint last); changing any part changes the result */
export function hashKey(...parts: Array<string | number>): string {
  return crypto.createHash('sha256').update(parts.join('\u0000')).digest('hex')
}

function kvDir(root: string): string {
  return path.join(root, 'kv')
}

/** Read one cache entry; return null if missing or corrupted (delete corrupt entries along the way; do not leave them lingering) */
export async function cacheGet(root: string, key: string): Promise<unknown | null> {
  const file = path.join(kvDir(root), `${key}.json`)
  try {
    const raw = await fsp.readFile(file, 'utf-8')
    return JSON.parse(raw)
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code
    if (code === 'ENOENT') return null
    // Parse failure = a half-written file interrupted on disk: delete it and recompute next time
    if (!(code === 'EACCES' || code === 'EPERM')) {
      await fsp.unlink(file).catch(() => undefined)
    }
    return null
  }
}

/** Write one cache entry; run the capacity guard alongside */
export async function cacheSet(root: string, key: string, value: unknown): Promise<void> {
  const dir = kvDir(root)
  await fsp.mkdir(dir, { recursive: true })
  const file = path.join(dir, `${key}.json`)
  // Write a temp file then rename: a half-JSON cache is no cache at all, and makes it look like recognition broke
  const tmp = `${file}.${Date.now().toString(36)}.tmp`
  try {
    await fsp.writeFile(tmp, JSON.stringify(value ?? null), 'utf-8')
    await fsp.rename(tmp, file)
  } catch {
    await fsp.unlink(tmp).catch(() => undefined)
    return
  }
  sweepCount += 1
  if (sweepCount >= SWEEP_EVERY) {
    sweepCount = 0
    void sweepCache(dir).catch(() => undefined)
  }
}

let sweepCount = 0

/** When over capacity, evict oldest by mtime until back under the limit */
async function sweepCache(dir: string): Promise<void> {
  const entries = await fsp.readdir(dir).catch(() => [] as string[])
  const files: Array<{ name: string; size: number; mtimeMs: number }> = []
  for (const name of entries) {
    if (!name.endsWith('.json')) continue
    const st = await fsp.stat(path.join(dir, name)).catch(() => null)
    if (st) files.push({ name, size: st.size, mtimeMs: st.mtimeMs })
  }
  let total = files.reduce((sum, f) => sum + f.size, 0)
  if (total <= MAX_TOTAL_BYTES) return
  files.sort((a, b) => a.mtimeMs - b.mtimeMs)
  for (const f of files) {
    if (total <= MAX_TOTAL_BYTES) break
    await fsp.unlink(path.join(dir, f.name)).catch(() => undefined)
    total -= f.size
  }
}
