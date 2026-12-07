/**
 * 大文件流式下载的公共底座：模型权重和 llama.cpp 运行时共用。
 *
 * 关键约束只有三条：
 * 1. 先写 `.part`，收到完整字节数后再原子改名；半截文件不会被下一层当成成品。
 * 2. 服务端支持 Range 时从 `.part` 当前长度续传；不支持时回 200，自动从头写。
 * 3. 进度只按块回调，调用方决定怎么发 IPC；这里不碰 BrowserWindow。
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
  /** 已写入总字节数（包含续传前的 .part） */
  onProgress?: (received: number) => void
}

/**
 * 下载到 destPath。目标已完整时直接返回；`.part` 存在则按 Range 续传。
 * 返回实际写入字节数；不足 expected 会抛错，不会把半截文件改名。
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

  // 服务端不认 Range 时会回 200：从头写，不能把整份响应追加到旧 .part 后面。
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

  if (received < expected) throw new Error(`下载不完整：${path.basename(destPath)}`)
  await fsp.rename(partPath, destPath)
  return received
}
