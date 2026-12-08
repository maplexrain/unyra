/**
 * PaddleOCR-VL-1.8 本地模型下载器（主进程）。
 *
 * 为什么放在能力模块里而不是渲染层：1.7 GB 的流式下载、断点续传和目录写入只有主进程
 * 做得稳；渲染层 CSP 够不着外网，也不该把大文件读进内存。模型的“安装位置”由用户在
 * 系统目录选择器里指定，应用只负责往那里写文件，不把模型塞进安装包。
 *
 * 模型跑在哪：应用把 llama.cpp 运行时也下载到同一目录，并由主进程拉起
 * llama-server 提供 OpenAI 兼容服务。设置页只让用户选一个目录，下载、解压、
 * 启动、健康检查都自动完成；OCR 请求仍走同一条本地适配器调用链。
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
/** 后台任务失败后组件可能已经不在了；留一份错误给重新打开的设置页看。 */
let lastDownloadError: { dir: string; error: string } | null = null

function emitProgress(payload: CapsPaddleProgress): void {
  // 进度同时喂给全局 inflight 快照与所有窗口：发起下载的设置页可能已经卸载，
  // 重新挂载 / 另一个窗口打开设置时要靠 status().download 和这条广播接上。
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
      // 旧文件不完整时清掉，避免把半截文件当成可续传的 .part。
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

    // 一份落盘说明，方便用户知道这个目录里是什么版本、运行环境装在哪。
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
