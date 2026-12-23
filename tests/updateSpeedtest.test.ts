import { describe, expect, it } from 'vitest'
import {
  measureDownloadSpeed,
  measureUploadSpeed,
  runSpeedTest,
  type SpeedFetch,
  type SpeedResponse,
} from '../electron/update-speedtest-core'

function streamResponse(chunks: Uint8Array[], signal?: AbortSignal, delayMs = 0): SpeedResponse {
  let index = 0
  return {
    ok: true,
    status: 200,
    body: {
      getReader: () => ({
        read: async () => {
          if (signal?.aborted) throw new Error('aborted')
          if (delayMs > 0) {
            await new Promise<void>((resolve, reject) => {
              const timer = setTimeout(resolve, delayMs)
              signal?.addEventListener(
                'abort',
                () => {
                  clearTimeout(timer)
                  reject(new Error('aborted'))
                },
                { once: true },
              )
            })
          }
          if (index >= chunks.length) return { done: true }
          return { done: false, value: chunks[index++] }
        },
        cancel: async () => {},
      }),
    },
  }
}

function infiniteStreamResponse(signal?: AbortSignal, delayMs = 0): SpeedResponse {
  const chunk = new Uint8Array(1024)
  let cancelled = false
  return {
    ok: true,
    status: 200,
    body: {
      getReader: () => ({
        read: async () => {
          if (cancelled || signal?.aborted) throw new Error('aborted')
          if (delayMs > 0) {
            await new Promise<void>((resolve, reject) => {
              const timer = setTimeout(resolve, delayMs)
              signal?.addEventListener(
                'abort',
                () => {
                  clearTimeout(timer)
                  reject(new Error('aborted'))
                },
                { once: true },
              )
            })
          }
          return { done: false, value: chunk }
        },
        cancel: async () => {
          cancelled = true
        },
      }),
    },
  }
}

describe('update speed test core', () => {
  it('measures download throughput from streamed chunks', async () => {
    const fetchImpl: SpeedFetch = async () =>
      streamResponse([new Uint8Array(1024), new Uint8Array(2048)])
    const bps = await measureDownloadSpeed(fetchImpl, { bytes: 4096, maxDurationMs: 1000 })
    expect(bps).toBeGreaterThan(0)
    expect(Number.isFinite(bps)).toBe(true)
  })

  it('returns partial speed when the download window expires', async () => {
    const fetchImpl: SpeedFetch = async (_url, init) =>
      infiniteStreamResponse(init?.signal, 10)
    const bps = await measureDownloadSpeed(fetchImpl, { bytes: 1_000_000, maxDurationMs: 35 })
    expect(bps).toBeGreaterThan(0)
  })

  it('throws when download returns no data or HTTP error', async () => {
    const noBody: SpeedFetch = async () => ({ ok: true, status: 200, body: null })
    await expect(measureDownloadSpeed(noBody, { maxDurationMs: 200 })).rejects.toThrow('HTTP 200')
    const bad: SpeedFetch = async () => ({ ok: false, status: 503, body: null })
    await expect(measureDownloadSpeed(bad, { maxDurationMs: 200 })).rejects.toThrow('HTTP 503')
  })

  it('measures upload throughput and sends the requested payload size', async () => {
    let receivedSize = 0
    let receivedUrl = ''
    const fetchImpl: SpeedFetch = async (url, init) => {
      receivedUrl = url
      receivedSize = init?.body?.byteLength ?? 0
      return { ok: true, status: 200, body: null }
    }
    const bps = await measureUploadSpeed(fetchImpl, { bytes: 4096 })
    expect(receivedUrl).toContain('speed.cloudflare.com/__up')
    expect(receivedSize).toBe(4096)
    expect(bps).toBeGreaterThan(0)
  })

  it('reports partial success when only one direction fails', async () => {
    const fetchImpl: SpeedFetch = async (url, init) => {
      if (url.includes('__down')) return { ok: false, status: 500, body: null }
      expect(init?.method).toBe('POST')
      return { ok: true, status: 200, body: null }
    }
    const result = await runSpeedTest(fetchImpl)
    expect(result.downloadBps).toBeUndefined()
    expect(result.downloadError).toContain('HTTP 500')
    expect(result.uploadBps).toBeGreaterThan(0)
    expect(result.uploadError).toBeUndefined()
    expect(result.error).toBeUndefined()
  })

  it('reports a combined error when both directions fail', async () => {
    const fetchImpl: SpeedFetch = async () => {
      throw new Error('offline')
    }
    const result = await runSpeedTest(fetchImpl)
    expect(result.downloadBps).toBeUndefined()
    expect(result.uploadBps).toBeUndefined()
    expect(result.downloadError).toContain('offline')
    expect(result.uploadError).toContain('offline')
    expect(result.error).toContain('offline')
  })
})