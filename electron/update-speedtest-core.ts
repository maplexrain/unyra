/**
 * Network upload/download speed measurement core.
 *
 * Uses Cloudflare's public speed-test endpoints (same protocol as speed.cloudflare.com) through an
 * injected fetch implementation so it can respect Electron's system proxy in production and be tested
 * with fakes in unit tests. Download stops after a short time window and reports partial throughput,
 * so slow connections still get a usable result instead of a timeout error.
 */

import { randomBytes } from 'node:crypto'
import type { UpdateSpeedTestResult } from '../shared/ipc'

export type { UpdateSpeedTestResult }

export interface SpeedReader {
  read(): Promise<{ done: boolean; value?: Uint8Array }>
  cancel(): Promise<void>
}

export interface SpeedResponse {
  ok: boolean
  status: number
  body: { getReader(): SpeedReader } | null
}

export interface SpeedFetchInit {
  method?: string
  headers?: Record<string, string>
  body?: Uint8Array
  signal?: AbortSignal
}

export type SpeedFetch = (url: string, init?: SpeedFetchInit) => Promise<SpeedResponse>

export const SPEEDTEST_DOWNLOAD_URL = 'https://speed.cloudflare.com/__down?bytes='
export const SPEEDTEST_UPLOAD_URL = 'https://speed.cloudflare.com/__up'
// Cloudflare rejects `__down` requests above 10,000,000 bytes with HTTP 403.
// A single 10 MB transfer is still enough to measure speed inside the time window below.
export const SPEEDTEST_DOWNLOAD_BYTES = 10_000_000
export const SPEEDTEST_UPLOAD_BYTES = 2 * 1024 * 1024
export const SPEEDTEST_CONNECT_TIMEOUT_MS = 8000
export const SPEEDTEST_DOWNLOAD_WINDOW_MS = 7000
export const SPEEDTEST_UPLOAD_TIMEOUT_MS = 15_000

const now = (): number => performance.now()

function errorText(err: unknown): string {
  return err instanceof Error ? err.message : String(err)
}

export interface MeasureDownloadOptions {
  /** Total payload requested from the server */
  bytes?: number
  /** Stop reading and use the partial result after this much transfer time */
  maxDurationMs?: number
  /** Max time to wait for response headers */
  connectTimeoutMs?: number
}

export async function measureDownloadSpeed(
  fetchImpl: SpeedFetch,
  options: MeasureDownloadOptions = {},
): Promise<number> {
  const totalBytes = options.bytes ?? SPEEDTEST_DOWNLOAD_BYTES
  const maxDurationMs = options.maxDurationMs ?? SPEEDTEST_DOWNLOAD_WINDOW_MS
  const connectTimeoutMs = options.connectTimeoutMs ?? SPEEDTEST_CONNECT_TIMEOUT_MS
  const url = `${SPEEDTEST_DOWNLOAD_URL}${totalBytes}`
  const controller = new AbortController()
  const connectTimer = setTimeout(() => controller.abort(), connectTimeoutMs)
  let windowExpired = false
  let windowTimer: ReturnType<typeof setTimeout> | null = null
  let started = 0
  let bytes = 0
  try {
    const res = await fetchImpl(url, {
      headers: { 'Cache-Control': 'no-store', Pragma: 'no-cache' },
      signal: controller.signal,
    })
    clearTimeout(connectTimer)
    if (!res.ok || !res.body) throw new Error(`HTTP ${res.status}`)
    const reader = res.body.getReader()
    started = now()
    windowTimer = setTimeout(() => {
      windowExpired = true
      controller.abort()
    }, maxDurationMs)
    try {
      while (true) {
        const { done, value } = await reader.read()
        if (done) break
        bytes += value?.byteLength ?? 0
      }
    } catch (err) {
      if (!windowExpired || bytes <= 0) throw err
    } finally {
      try {
        await reader.cancel()
      } catch {
        // The stream may already be closed/aborted.
      }
    }
  } finally {
    clearTimeout(connectTimer)
    if (windowTimer != null) clearTimeout(windowTimer)
  }
  if (bytes <= 0) throw new Error('No download data received')
  const elapsedSeconds = Math.max(0.05, (now() - started) / 1000)
  return bytes / elapsedSeconds
}

export interface MeasureUploadOptions {
  bytes?: number
  maxDurationMs?: number
}

export async function measureUploadSpeed(
  fetchImpl: SpeedFetch,
  options: MeasureUploadOptions = {},
): Promise<number> {
  const totalBytes = options.bytes ?? SPEEDTEST_UPLOAD_BYTES
  const maxDurationMs = options.maxDurationMs ?? SPEEDTEST_UPLOAD_TIMEOUT_MS
  const payload = randomBytes(totalBytes)
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), maxDurationMs)
  const started = now()
  try {
    const res = await fetchImpl(SPEEDTEST_UPLOAD_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/octet-stream',
        'Cache-Control': 'no-store',
      },
      body: payload,
      signal: controller.signal,
    })
    if (!res.ok) throw new Error(`HTTP ${res.status}`)
  } finally {
    clearTimeout(timer)
  }
  const elapsedSeconds = Math.max(0.05, (now() - started) / 1000)
  return totalBytes / elapsedSeconds
}

/** Run download then upload sequentially so the two measurements do not compete for bandwidth. */
export async function runSpeedTest(fetchImpl: SpeedFetch): Promise<UpdateSpeedTestResult> {
  let downloadBps: number | undefined
  let uploadBps: number | undefined
  let downloadError: string | undefined
  let uploadError: string | undefined
  try {
    downloadBps = await measureDownloadSpeed(fetchImpl)
  } catch (err) {
    downloadError = errorText(err)
  }
  try {
    uploadBps = await measureUploadSpeed(fetchImpl)
  } catch (err) {
    uploadError = errorText(err)
  }
  const failedBoth = downloadBps === undefined && uploadBps === undefined
  return {
    downloadBps,
    uploadBps,
    downloadError,
    uploadError,
    error: failedBoth ? (downloadError ?? uploadError ?? 'Speed test failed') : undefined,
  }
}