/**
 * PaddleOCR-VL-1.8 local model downloader (main process).
 *
 * Why it lives in the capability module rather than the renderer: a 1.7 GB streaming download,
 * resume, and directory writes are only reliable from the main process; the renderer's CSP cannot
 * reach the public network, and large files must not be read into renderer memory. The model's
 * "install location" is picked by the user in a system directory picker; the app only writes files
 * there and does not bundle the model into the installer.
 *
 * Where the model runs: the app also downloads the llama.cpp runtime into the same directory, and
 * the main process launches llama-server to serve an OpenAI-compatible endpoint. The settings page
 * only asks the user to pick a directory; download, extraction, launch, and health checks run
 * automatically. OCR requests still go through the same local adapter call chain.
 */

import { BrowserWindow, dialog, type OpenDialogOptions } from 'electron'
import fsp from 'node:fs/promises'
import path from 'node:path'
import {
  PADDLE_OCR_FILES,
  PADDLE_OCR_MODEL_ID,
  PADDLE_OCR_TOTAL_BYTES,
  PADDLE_OCR_DOWNLOAD_SOURCES,
  PADDLE_RUNTIME_TOTAL_BYTES,
} from '../../shared/paddleOcr'
import type {
  CapsPaddleDownloadResult,
  CapsPaddleFileStatus,
  CapsPaddleModelStatus,
  CapsPaddlePickResult,
  CapsPaddleProgress,
} from '../../shared/ipc/capabilities'
import { fileSize, streamToFile } from './paddleDownload'
import {
  ensurePaddleServer,
  installPaddleRuntime,
  paddleRuntimeStatus,
  paddleServiceStatus,
} from './paddleRuntime'

function normalizeDir(raw: unknown): string {
  const dir = typeof raw === 'string' ? raw.trim() : ''
  if (!dir || !path.isAbsolute(dir)) throw new Error('请选择有效的模型下载目录')
  return path.resolve(dir)
}

async function fileComplete(filePath: string, expected: number): Promise<boolean> {
  return (await fileSize(filePath)) >= expected
}

export async function paddleModelStatus(rawDir: unknown): Promise<CapsPaddleModelStatus> {
  const dir = typeof rawDir === 'string' ? rawDir.trim() : ''
  const files: CapsPaddleFileStatus[] = []
  let bytes = 0

  for (const spec of PADDLE_OCR_FILES) {
    const finalBytes = dir ? await fileSize(path.join(dir, spec.name)) : 0
    const partBytes = dir ? await fileSize(path.join(dir, spec.name + '.part')) : 0
    const complete = finalBytes >= spec.bytes
    const have = complete ? spec.bytes : Math.min(spec.bytes, finalBytes + partBytes)
    bytes += have
    files.push({
      name: spec.name,
      bytes: have,
      totalBytes: spec.bytes,
      complete,
    })
  }

  const runtime = dir ? await paddleRuntimeStatus(dir) : { installed: false }
  return {
    dir,
    installed: files.every((f) => f.complete),
    bytes,
    totalBytes: PADDLE_OCR_TOTAL_BYTES,
    files,
    runtime,
    service: paddleServiceStatus(),
    ...(inflight ? { download: { ...inflight.progress } } : {}),
    ...(!inflight && lastDownloadError?.dir === dir ? { downloadError: lastDownloadError.error } : {}),
  }
}

export async function pickPaddleModelDir(): Promise<CapsPaddlePickResult> {
  const opts: OpenDialogOptions = {
    title: '选择 PaddleOCR-VL-1.8 模型下载位置',
    properties: ['openDirectory', 'createDirectory'],
  }
  const win = BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0] ?? null
  const res = win ? await dialog.showOpenDialog(win, opts) : await dialog.showOpenDialog(opts)
  if (res.canceled || !res.filePaths?.length) return { canceled: true, dir: null }
  return { canceled: false, dir: res.filePaths[0] }
}

interface Inflight {
  controller: AbortController
  dir: string
  progress: CapsPaddleProgress
}

let inflight: Inflight | null = null
/** After a background task fails the component may be gone; keep an error for the settings page reopened later. */
let lastDownloadError: { dir: string; error: string } | null = null

function emitProgress(payload: CapsPaddleProgress): void {
  // Feed progress to both the global inflight snapshot and every window: the settings page that started the download may have unmounted,
  // and on remount / settings opened in another window, status().download and this broadcast are how it reconnects.
  if (inflight) inflight.progress = payload
  for (const win of BrowserWindow.getAllWindows()) {
    if (!win.isDestroyed()) win.webContents.send('caps:paddle:progress', payload)
  }
}

export async function downloadPaddleModel(
  rawDir: unknown,
): Promise<CapsPaddleDownloadResult> {
  let dir: string
  try {
    dir = normalizeDir(rawDir)
    await fsp.mkdir(dir, { recursive: true })
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : '模型目录不可用' }
  }

  if (inflight) return { ok: false, error: '已有模型正在下载中，请稍候' }

  const controller = new AbortController()
  const initial: CapsPaddleProgress = {
    dir,
    file: '',
    received: 0,
    total: PADDLE_OCR_TOTAL_BYTES + PADDLE_RUNTIME_TOTAL_BYTES,
    percent: 0,
    note: '准备安装模型与运行环境',
  }
  inflight = { controller, dir, progress: initial }
  lastDownloadError = null
  emitProgress(initial)
  let doneBytes = 0

  try {
    for (const spec of PADDLE_OCR_FILES) {
      if (controller.signal.aborted) return { ok: false, error: '已取消下载' }
      const finalPath = path.join(dir, spec.name)
      if (await fileComplete(finalPath, spec.bytes)) {
        doneBytes += spec.bytes
        continue
      }
      // Remove incomplete old files so a partial file is not mistaken for a resumable .part.
      if ((await fileSize(finalPath)) > 0) await fsp.rm(finalPath, { force: true })

      let downloaded = false
      let lastError = ''
      for (const base of PADDLE_OCR_DOWNLOAD_SOURCES) {
        if (controller.signal.aborted) break
        try {
          const url = base + encodeURIComponent(spec.name)
          let lastReported = 0
          const bytes = await streamToFile({
            url,
            destPath: finalPath,
            expected: spec.bytes,
            signal: controller.signal,
            onProgress: (received) => {
              if (received - lastReported < 256 * 1024) return
              lastReported = received
              emitProgress({
                dir,
                file: spec.name,
                received: doneBytes + received,
                total: PADDLE_OCR_TOTAL_BYTES + PADDLE_RUNTIME_TOTAL_BYTES,
                percent: Math.min(97, Math.round(((doneBytes + received) / (PADDLE_OCR_TOTAL_BYTES + PADDLE_RUNTIME_TOTAL_BYTES)) * 100)),
                note: `正在下载 ${spec.name}`,
              })
            },
          })
          doneBytes += bytes
          downloaded = true
          break
        } catch (err) {
          if (controller.signal.aborted) break
          lastError = err instanceof Error ? err.message : String(err)
        }
      }
      if (controller.signal.aborted) return { ok: false, error: '已取消下载' }
      if (!downloaded) throw new Error(`下载 ${spec.name} 失败${lastError ? `：${lastError}` : ''}`)

      emitProgress({
        dir,
        file: spec.name,
        received: doneBytes,
        total: PADDLE_OCR_TOTAL_BYTES + PADDLE_RUNTIME_TOTAL_BYTES,
        percent: Math.round((doneBytes / (PADDLE_OCR_TOTAL_BYTES + PADDLE_RUNTIME_TOTAL_BYTES)) * 100),
        note: `已完成 ${spec.name}`,
      })
    }

    emitProgress({
      dir,
      file: '',
      received: PADDLE_OCR_TOTAL_BYTES,
      total: PADDLE_OCR_TOTAL_BYTES + PADDLE_RUNTIME_TOTAL_BYTES,
      percent: Math.round((PADDLE_OCR_TOTAL_BYTES / (PADDLE_OCR_TOTAL_BYTES + PADDLE_RUNTIME_TOTAL_BYTES)) * 100),
      note: '模型下载完成，正在安装运行环境',
    })

    const runtime = await installPaddleRuntime(dir, controller.signal, (p) =>
      emitProgress(p),
    )
    if (!runtime.installed) {
      lastDownloadError = { dir, error: '运行环境不完整；当前平台暂不支持自动安装 llama.cpp' }
      return {
        ok: false,
        status: await paddleModelStatus(dir),
        error: '运行环境不完整；当前平台暂不支持自动安装 llama.cpp',
      }
    }

    emitProgress({
      dir,
      file: '',
      received: 1,
      total: 1,
      percent: 100,
      note: '运行环境就绪，正在启动本地 OCR 服务',
    })
    const started = await ensurePaddleServer(dir)
    const status = await paddleModelStatus(dir)

    // A note written to disk, so the user can tell which version is in this directory and where the runtime is installed.
    await fsp
      .writeFile(
        path.join(dir, 'paddleocr-vl-1.8.json'),
        JSON.stringify(
          {
            id: PADDLE_OCR_MODEL_ID,
            name: 'PaddleOCR-VL-1.8',
            files: PADDLE_OCR_FILES.map((f) => f.name),
            runtime: runtime.kind ? { kind: runtime.kind, version: runtime.version } : undefined,
            downloadedAt: Date.now(),
          },
          null,
          2,
        ),
        'utf-8',
      )
      .catch(() => {})

    if (!started.ok) {
      const message = started.error || '本地 OCR 服务启动失败'
      lastDownloadError = { dir, error: message }
      return { ok: false, status, error: message }
    }
    emitProgress({
      dir,
      file: '',
      received: 1,
      total: 1,
      percent: 100,
      note: '本地 OCR 服务已启动',
    })
    return { ok: true, status: await paddleModelStatus(dir) }
  } catch (err) {
    const message = err instanceof Error ? err.message : '模型下载失败'
    if (!controller.signal.aborted) lastDownloadError = { dir, error: message }
    return {
      ok: false,
      status: await paddleModelStatus(dir).catch(() => undefined),
      error: message,
    }
  } finally {
    inflight = null
  }
}

export function cancelPaddleDownload(): boolean {
  if (!inflight) return false
  inflight.controller.abort()
  return true
}
