// @vitest-environment node
/**
 * Range serving for local media (`moji-media://` shares this implementation with `moji-pdf://`).
 *
 * The bug: a 338 MB recording could not play because the whole file was read into a base64 data
 * URL (200 MB cap, plus a copy a third larger). A player asks for ranges instead — this pins the
 * server side of that contract, without needing a window.
 */
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { serveFileStream } from '../electron/stream-file'

let dir = ''
let file = ''
const CONTENT = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ' // 26 bytes

beforeAll(async () => {
  dir = await mkdtemp(path.join(os.tmpdir(), 'unyra-stream-'))
  file = path.join(dir, 'clip.mp4')
  await writeFile(file, CONTENT, 'utf8')
})

afterAll(async () => {
  if (dir) await rm(dir, { recursive: true, force: true })
})

async function bodyText(res: Response): Promise<string> {
  const buf = await res.arrayBuffer()
  return Buffer.from(buf).toString('utf8')
}

describe('本地媒体 Range 服务', () => {
  it('无 Range 时整文件返回，并声明支持 Range（播放器据此才会拖动时间轴）', async () => {
    const res = await serveFileStream(file, null, 'video/mp4')
    expect(res.status).toBe(200)
    expect(res.headers.get('content-type')).toBe('video/mp4')
    expect(res.headers.get('content-length')).toBe(String(CONTENT.length))
    expect(res.headers.get('accept-ranges')).toBe('bytes')
    expect(await bodyText(res)).toBe(CONTENT)
  })

  it('带 Range 时返回 206 与对应的字节段（只发这一段，不读整个文件）', async () => {
    const res = await serveFileStream(file, 'bytes=5-9', 'video/mp4')
    expect(res.status).toBe(206)
    expect(res.headers.get('content-range')).toBe(`bytes 5-9/${CONTENT.length}`)
    expect(res.headers.get('content-length')).toBe('5')
    expect(await bodyText(res)).toBe('FGHIJ')
  })

  it('开区间与后缀区间都按 HTTP 语义解析', async () => {
    const open = await serveFileStream(file, 'bytes=20-', 'video/mp4')
    expect(open.status).toBe(206)
    expect(await bodyText(open)).toBe('UVWXYZ')

    const suffix = await serveFileStream(file, 'bytes=-4', 'video/mp4')
    expect(suffix.status).toBe(206)
    expect(await bodyText(suffix)).toBe('WXYZ')
  })

  it('越界要求 416，带着文件总长回话', async () => {
    const res = await serveFileStream(file, 'bytes=100-200', 'video/mp4')
    expect(res.status).toBe(416)
    expect(res.headers.get('content-range')).toBe(`bytes */${CONTENT.length}`)
  })

  it('文件不存在 / 不是文件时 404，不抛异常', async () => {
    expect((await serveFileStream(path.join(dir, 'nope.mp4'), null, 'video/mp4')).status).toBe(404)
    expect((await serveFileStream(dir, null, 'video/mp4')).status).toBe(404)
  })
})