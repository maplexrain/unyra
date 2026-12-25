/**
 * Shared base for streaming large-file downloads: used by both model weights and the llama.cpp
 * runtime.
 *
 * Only three key constraints:
 * 1. Write to `.part` first; rename atomically only after the full byte count arrives. A partial
 *    file is never treated as a finished artifact by the layer above.
 * 2. Resume from the current `.part` length with Range when the server supports it; if it returns
 *    200, restart writing from the beginning.
 * 3. Progress is reported per chunk only; the caller decides how to send IPC. This layer does not
 *    touch BrowserWindow.
 */

import fsp from 'node:fs/promises'
import crypto from 'node:crypto'
import path from 'node:path'

const PART_SUFFIX = '.part'

export async function fileSize(filePath: string): Promise<number> {
  try {
    return (await fsp.stat(filePath)).size
  } catch {
    return 0
  }
}

export async function sha256File(filePath: string): Promise<string> {
  const hash = crypto.createHash('sha256')
  const handle = await fsp.open(filePath, 'r')
  try {
    const buffer = Buffer.allocUnsafe(1024 * 1024)
    while (true) {
      const { bytesRead } = await handle.read(buffer, 0, buffer.length, null)
      if (!bytesRead) break
      hash.update(buffer.subarray(0, bytesRead))
    }
  } finally {
    await handle.close()
  }
  return hash.digest('hex')
}

export interface StreamToFileOpts {
  url: string
  destPath: string
  expected: number
  signal: AbortSignal
  /** Total bytes written (including the pre-existing .part before resume) */
  onProgress?: (received: number) => void
}

/**
 * Download to destPath. Return immediately if the target is already complete; resume via Range if
 * a `.part` exists. Returns the actual bytes written; throws if short of expected, and never renames
 * a partial file.
 */
export async function streamToFile(opts: StreamToFileOpts): Promise<number> {
  const { url, destPath, expected, signal, onProgress } = opts
  const partPath = destPath + PART_SUFFIX

  const finalBytes = await fileSize(destPath)
  if (finalBytes === expected) return finalBytes
  if (finalBytes > 0) await fsp.rm(destPath, { force: true })

  let start = await fileSize(partPath)
  if (start > expected) {
    await fsp.rm(partPath, { force: true })
    start = 0
  }
  if (start === expected) {
    await fsp.rename(partPath, destPath)
    return start
  }

  const res = await fetch(url, {
    redirect: 'follow',
    signal,
    headers: start > 0 ? { Range: `bytes=${start}-` } : undefined,
  })
  if (!res.ok || !res.body) throw new Error(`HTTP ${res.status}`)

  // A server that does not support Range returns 200: write from the start; do not append the whole response to the old .part.
  const append = start > 0 && res.status === 206
  if (!append) start = 0

  await fsp.mkdir(path.dirname(destPath), { recursive: true })
  const handle = await fsp.open(partPath, append ? 'a' : 'w')
  let received = start
  try {
    const reader = res.body.getReader()
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      if (!value?.length) continue
      await handle.write(value)
      received += value.length
      onProgress?.(received)
    }
  } finally {
    await handle.close()
  }

  if (received < expected) throw new Error(`Incomplete download: ${path.basename(destPath)}`)
  await fsp.rename(partPath, destPath)
  return received
}
