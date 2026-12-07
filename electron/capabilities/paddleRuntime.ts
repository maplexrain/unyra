/**
 * PaddleOCR-VL 的 llama.cpp 运行时与本地服务管理（主进程）。
 *
 * 普通用户不应该知道 llama.cpp、GGUF、端口这些东西：模型和运行时都下载到同一个
 * 用户目录，主进程拉起 llama-server 并做健康检查；OCR 调用仍然只看见一个
 * OpenAI 兼容地址。这个文件只负责“装运行时 + 起停服务”，不碰 OCR 请求。
 */

import { app } from 'electron'
import { execFile, spawn, type ChildProcess } from 'node:child_process'
import fsp from 'node:fs/promises'
import net from 'node:net'
import path from 'node:path'
import { promisify } from 'node:util'
import {
  PADDLE_OCR_DEFAULT_BASE_URL,
  PADDLE_OCR_FILES,
  PADDLE_OCR_PORT,
  PADDLE_OCR_SERVED_MODEL,
  PADDLE_OCR_TOTAL_BYTES,
  PADDLE_RUNTIME_ASSETS,
  PADDLE_RUNTIME_TOTAL_BYTES,
  PADDLE_RUNTIME_VERSION,
  type PaddleRuntimeAsset,
  type PaddleRuntimeKind,
} from '../../shared/paddleOcr'
import type {
  CapsPaddleModelStatus,
  CapsPaddleProgress,
  CapsPaddleRuntimeStatus,
  CapsPaddleServiceResult,
  CapsPaddleServiceState,
  CapsPaddleServiceStatus,
} from '../../shared/ipc/capabilities'
import { fileSize, sha256File, streamToFile } from './paddleDownload'

const execFileAsync = promisify(execFile)
const RUNTIME_DIR = 'runtime'
const RUNNING_POLL_MS = 500
const START_TIMEOUT_MS = 90_000

export interface PaddleRuntimePaths {
  root: string
  kind: PaddleRuntimeKind
  server: string
}

function normalizeDir(raw: unknown): string {
  const dir = typeof raw === 'string' ? raw.trim() : ''
  if (!dir || !path.isAbsolute(dir)) throw new Error('请选择有效的模型目录')
  return path.resolve(dir)
}

async function exists(filePath: string): Promise<boolean> {
  try {
    await fsp.access(filePath)
    return true
  } catch {
    return false
  }
}

function runtimePaths(modelDir: string, kind: PaddleRuntimeKind): PaddleRuntimePaths {
  const root = path.join(modelDir, RUNTIME_DIR, kind)
  return { root, kind, server: path.join(root, 'llama-server.exe') }
}

async function runtimeInstalled(modelDir: string, kind: PaddleRuntimeKind): Promise<boolean> {
  const p = runtimePaths(modelDir, kind)
  // 发布包是 launcher + impl DLL；只检查 exe 会在解压不完整时误判。
  return (
    (await exists(p.server)) &&
    (await exists(path.join(p.root, 'llama-server-impl.dll'))) &&
    (await exists(path.join(p.root, 'llama.dll')))
  )
}

export async function paddleRuntimeStatus(rawDir: unknown): Promise<CapsPaddleRuntimeStatus> {
  const dir = typeof rawDir === 'string' ? rawDir.trim() : ''
  if (!dir || process.platform !== 'win32') return { installed: false }
  for (const kind of ['vulkan', 'cpu'] as const) {
    if (await runtimeInstalled(path.resolve(dir), kind)) {
      return {
        installed: true,
        kind,
        version: PADDLE_RUNTIME_VERSION,
        path: runtimePaths(path.resolve(dir), kind).root,
      }
    }
  }
  return { installed: false }
}

function emitRuntimeProgress(
  onProgress: (p: CapsPaddleProgress) => void,
  dir: string,
  asset: PaddleRuntimeAsset,
  received: number,
  doneBytes: number,
): void {
  const total = Math.max(1, PADDLE_OCR_TOTAL_BYTES + PADDLE_RUNTIME_TOTAL_BYTES)
  onProgress({
    dir,
    file: asset.zipName,
    received: PADDLE_OCR_TOTAL_BYTES + doneBytes + received,
    total,
    percent: Math.min(99, Math.round(((PADDLE_OCR_TOTAL_BYTES + doneBytes + received) / total) * 100)),
    note: `正在下载运行环境（${asset.label}）`,
  })
}

async function downloadRuntimeAsset(
  dir: string,
  asset: PaddleRuntimeAsset,
  doneBytes: number,
  signal: AbortSignal,
  onProgress: (p: CapsPaddleProgress) => void,
): Promise<number> {
  const downloadDir = path.join(dir, RUNTIME_DIR, '.downloads')
  const zipPath = path.join(downloadDir, asset.zipName)
  await fsp.mkdir(downloadDir, { recursive: true })

  let lastReported = 0
  const needDownload = !(await exists(zipPath)) || (await fileSize(zipPath)) !== asset.bytes
  if (needDownload) {
    const urls = [asset.url, ...(asset.mirrors ?? [])]
    let lastError = ''
    for (const url of urls) {
      try {
        await streamToFile({
          url,
          destPath: zipPath,
          expected: asset.bytes,
          signal,
          onProgress: (received) => {
            if (received - lastReported < 256 * 1024) return
            lastReported = received
            emitRuntimeProgress(onProgress, dir, asset, received, doneBytes)
          },
        })
        lastError = ''
        break
      } catch (err) {
        if (signal.aborted) throw err
        lastError = err instanceof Error ? err.message : String(err)
      }
    }
    if (lastError) throw new Error(`运行环境下载失败：${asset.label}（${lastError}）`)
  }

  const hash = await sha256File(zipPath)
  if (hash.toLowerCase() !== asset.sha256.toLowerCase()) {
    await fsp.rm(zipPath, { force: true })
    throw new Error(`运行环境校验失败：${asset.label}`)
  }
  return asset.bytes
}

async function extractRuntimeZip(
  dir: string,
  asset: PaddleRuntimeAsset,
): Promise<void> {
  const zipPath = path.join(dir, RUNTIME_DIR, '.downloads', asset.zipName)
  const target = runtimePaths(dir, asset.kind).root
  const tmp = `${target}.extracting`
  await fsp.rm(tmp, { recursive: true, force: true })
  await fsp.mkdir(tmp, { recursive: true })
  try {
    // Windows 自带的 bsdtar 能解 zip；比引入一个只在 Windows 用的 zip 依赖干净。
    await execFileAsync('tar.exe', ['-xf', zipPath, '-C', tmp], { windowsHide: true })
    await fsp.rm(target, { recursive: true, force: true })
    await fsp.rename(tmp, target)
  } catch (err) {
    await fsp.rm(tmp, { recursive: true, force: true }).catch(() => {})
    throw new Error(
      `运行环境解压失败：${err instanceof Error ? err.message : String(err)}`,
    )
  }
}

/**
 * 装齐 Vulkan 和 CPU 两个运行时。Vulkan 先跑，失败时自动回落到 CPU；
 * 两个包合起来约 64 MB，相比 1.7 GB 的模型可以接受，换来“没有显卡也能用”。
 */
export async function installPaddleRuntime(
  rawDir: unknown,
  signal: AbortSignal,
  onProgress: (p: CapsPaddleProgress) => void,
): Promise<CapsPaddleRuntimeStatus> {
  const dir = normalizeDir(rawDir)
  if (process.platform !== 'win32') {
    return { installed: false }
  }
  await fsp.mkdir(path.join(dir, RUNTIME_DIR), { recursive: true })

  let doneBytes = 0
  for (const asset of PADDLE_RUNTIME_ASSETS) {
    if (signal.aborted) throw new Error('已取消下载')
    if (await runtimeInstalled(dir, asset.kind)) {
      doneBytes += asset.bytes
      continue
    }
    const bytes = await downloadRuntimeAsset(dir, asset, doneBytes, signal, onProgress)
    if (signal.aborted) throw new Error('已取消下载')
    await extractRuntimeZip(dir, asset)
    if (!(await runtimeInstalled(dir, asset.kind))) {
      throw new Error(`运行环境不完整：${asset.label}`)
    }
    doneBytes += bytes
    onProgress({
      dir,
      file: asset.zipName,
      received: PADDLE_OCR_TOTAL_BYTES + doneBytes,
      total: PADDLE_OCR_TOTAL_BYTES + PADDLE_RUNTIME_TOTAL_BYTES,
      percent: Math.round(((PADDLE_OCR_TOTAL_BYTES + doneBytes) / (PADDLE_OCR_TOTAL_BYTES + PADDLE_RUNTIME_TOTAL_BYTES)) * 100),
      note: `运行环境已就绪（${asset.label}）`,
    })
  }
  return paddleRuntimeStatus(dir)
}

/* ---------- llama-server 进程 ---------- */

interface RunningServer {
  child: ChildProcess
  dir: string
  baseUrl: string
  model: string
  kind: PaddleRuntimeKind
  stderr: string
  spawnError?: string
}

let running: RunningServer | null = null
let starting: Promise<CapsPaddleServiceResult> | null = null
let pendingStart: Promise<CapsPaddleServiceResult> | null = null

function serviceBaseUrl(): string {
  return PADDLE_OCR_DEFAULT_BASE_URL
}

function baseServiceStatus(
  state: CapsPaddleServiceState,
  error?: string,
): CapsPaddleServiceStatus {
  return {
    state,
    baseUrl: serviceBaseUrl(),
    model: PADDLE_OCR_SERVED_MODEL,
    pid: running?.child.pid,
    error,
  }
}

export function paddleServiceStatus(): CapsPaddleServiceStatus {
  if (!running) return baseServiceStatus('stopped')
  if (running.child.exitCode !== null || running.child.killed) {
    return baseServiceStatus('error', running.stderr.trim().slice(-800) || '推理服务已退出')
  }
  return baseServiceStatus('running')
}

async function healthOk(baseUrl: string): Promise<boolean> {
  const ctrl = new AbortController()
  const timer = setTimeout(() => ctrl.abort(), 800)
  try {
    const res = await fetch(`${baseUrl.replace(/\/+$/, '')}/models`, {
      signal: ctrl.signal,
    })
    return res.ok
  } catch {
    return false
  } finally {
    clearTimeout(timer)
  }
}

async function portOpen(port: number): Promise<boolean> {
  return await new Promise((resolve) => {
    const socket = net.createConnection({ host: '127.0.0.1', port })
    const done = (open: boolean): void => {
      socket.destroy()
      resolve(open)
    }
    socket.once('connect', () => done(true))
    socket.once('error', () => done(false))
    socket.setTimeout(500, () => done(false))
  })
}

async function modelFilesReady(dir: string): Promise<boolean> {
  for (const file of PADDLE_OCR_FILES) {
    if ((await fileSize(path.join(dir, file.name))) < file.bytes) return false
  }
  return true
}

function pushLog(prev: string, chunk: Buffer): string {
  const next = prev + chunk.toString()
  return next.length > 4000 ? next.slice(-4000) : next
}

async function stopRunning(): Promise<void> {
  const current = running
  running = null
  if (!current?.child.pid) return
  const { child } = current
  try {
    child.kill()
  } catch {
    // 已经退出
  }
  await new Promise((resolve) => setTimeout(resolve, 300))
  if (child.exitCode === null) {
    try {
      await execFileAsync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true })
    } catch {
      // 已经退出
    }
  }
}

function spawnServer(
  dir: string,
  kind: PaddleRuntimeKind,
  baseUrl: string,
  model: string,
): RunningServer {
  const paths = runtimePaths(dir, kind)
  const url = new URL(baseUrl)
  const host = url.hostname || '127.0.0.1'
  const port = url.port || String(PADDLE_OCR_PORT)
  const args = [
    '--model', path.join(dir, PADDLE_OCR_FILES[0].name),
    '--mmproj', path.join(dir, PADDLE_OCR_FILES[1].name),
    '--alias', model,
    '--host', host,
    '--port', port,
    '--ctx-size', '16384',
    '--n-gpu-layers', kind === 'vulkan' ? '99' : '0',
    '--parallel', '1',
    '--temp', '0',
  ]
  const child = spawn(paths.server, args, {
    cwd: paths.root,
    windowsHide: true,
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  const server: RunningServer = { child, dir, baseUrl, model, kind, stderr: '' }
  child.stderr?.on('data', (chunk: Buffer) => {
    server.stderr = pushLog(server.stderr, chunk)
  })
  child.stdout?.on('data', (chunk: Buffer) => {
    server.stderr = pushLog(server.stderr, chunk)
  })
  child.once('error', (err) => {
    server.spawnError = err.message
    server.stderr = pushLog(server.stderr, Buffer.from(err.message))
    if (running === server) running = null
  })
  child.once('exit', () => {
    if (running === server) {
      running = null
    }
  })
  running = server
  return server
}

async function waitForHealthy(server: RunningServer): Promise<void> {
  const deadline = Date.now() + START_TIMEOUT_MS
  while (Date.now() < deadline) {
    if (server.spawnError) throw new Error(server.spawnError)
    if (server.child.exitCode !== null) {
      throw new Error(server.stderr.trim().slice(-1200) || '推理服务启动后退出')
    }
    if (await healthOk(server.baseUrl)) return
    await new Promise((resolve) => setTimeout(resolve, RUNNING_POLL_MS))
  }
  throw new Error('推理服务启动超时（可尝试重新启动或换 CPU 模式）')
}

async function startWithKind(
  dir: string,
  kind: PaddleRuntimeKind,
  baseUrl: string,
  model: string,
): Promise<CapsPaddleServiceResult> {
  if (!(await runtimeInstalled(dir, kind))) {
    return { ok: false, error: '运行环境未安装，请先执行一键安装' }
  }
  const server = spawnServer(dir, kind, baseUrl, model)
  try {
    await waitForHealthy(server)
    return { ok: true, status: await paddleStatusFor(dir) }
  } catch (err) {
    await stopRunning()
    return {
      ok: false,
      error: `${kind === 'vulkan' ? 'GPU' : 'CPU'} 推理服务启动失败：${
        err instanceof Error ? err.message : String(err)
      }`,
    }
  }
}

async function paddleStatusFor(dir: string): Promise<CapsPaddleModelStatus> {
  const [base, runtime] = await Promise.all([
    import('./paddle').then((m) => m.paddleModelStatus(dir)),
    paddleRuntimeStatus(dir),
  ])
  return {
    ...base,
    runtime,
    service: paddleServiceStatus(),
  }
}

/**
 * 确保服务在跑：已有进程且健康直接返回；端口被别的程序占用则报错；
 * 优先 Vulkan，启动失败自动用 CPU 运行时再试一次。
 */
export async function ensurePaddleServer(rawDir: unknown): Promise<CapsPaddleServiceResult> {
  let dir: string
  try {
    dir = normalizeDir(rawDir)
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : '模型目录不可用' }
  }
  if (starting) return starting
  if (running && running.dir === dir && (await healthOk(running.baseUrl))) {
    return { ok: true, status: await paddleStatusFor(dir) }
  }
  // 用户换了模型目录：旧进程还占着端口，先收掉再起新的。
  if (running && running.dir !== dir) await stopRunning()
  // 同目录但健康检查失败：多半是进程已僵死，收掉后走重新拉起。
  if (running && running.dir === dir) await stopRunning()

  const baseUrl = serviceBaseUrl()
  const model = PADDLE_OCR_SERVED_MODEL
  if (await healthOk(baseUrl)) {
    // 端口上已有兼容服务：不抢进程，直接把它当作可用的本地服务。
    return { ok: true, status: await paddleStatusFor(dir) }
  }
  if (await portOpen(PADDLE_OCR_PORT)) {
    return { ok: false, error: `端口 ${PADDLE_OCR_PORT} 已被占用，请关闭占用程序后重试` }
  }
  if (!(await modelFilesReady(dir))) {
    return { ok: false, error: '模型文件还未下载完整，请先执行一键安装' }
  }

  const work = (async (): Promise<CapsPaddleServiceResult> => {
    const runtime = await paddleRuntimeStatus(dir)
    if (!runtime.installed) {
      return { ok: false, error: '运行环境未安装，请先执行一键安装' }
    }
    await stopRunning()
    const first = await startWithKind(dir, runtime.kind ?? 'vulkan', baseUrl, model)
    if (first.ok) return first
    if ((runtime.kind ?? 'vulkan') === 'vulkan' && (await runtimeInstalled(dir, 'cpu'))) {
      const second = await startWithKind(dir, 'cpu', baseUrl, model)
      if (second.ok) return second
      return { ok: false, error: `${first.error}；CPU 回落也失败：${second.error}` }
    }
    return first
  })()

  starting = work
  try {
    return await work
  } finally {
    starting = null
  }
}

export async function startPaddleServer(rawDir: unknown): Promise<CapsPaddleServiceResult> {
  if (pendingStart) return pendingStart
  pendingStart = ensurePaddleServer(rawDir)
  try {
    return await pendingStart
  } finally {
    pendingStart = null
  }
}

export async function stopPaddleServer(): Promise<CapsPaddleServiceResult> {
  await stopRunning()
  return { ok: true }
}

/* 应用退出时不让 llama-server 留在后台。before-quit 不能 await，kill 是同步的。 */
app.on('before-quit', () => {
  if (running?.child.pid) {
    try {
      running.child.kill()
    } catch {
      // 已经退出
    }
  }
})
