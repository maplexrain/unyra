/**
 * One-click install panel for PaddleOCR-VL-1.8.
 *
 * Ordinary users only pick a directory: the main process downloads the ~1.7 GB GGUF
 * weights and the ~64 MB llama.cpp runtime in turn, unzips and starts the local OpenAI
 * compatible service. Without GPU / Vulkan it falls back to the CPU runtime automatically;
 * users need not set up an environment or open a terminal.
 */

import { useEffect, useRef, useState } from 'react'
import {
  AlertCircle,
  CheckCircle2,
  Download,
  FolderOpen,
  Info,
  Play,
  Square,
  X,
} from 'lucide-react'
import { t } from '../../i18n'
import { isElectron, native } from '../../lib/native'
import {
  PADDLE_OCR_DEFAULT_BASE_URL,
  PADDLE_OCR_SERVED_MODEL,
  PADDLE_OCR_TOTAL_BYTES,
  PADDLE_RUNTIME_TOTAL_BYTES,
} from '../../../shared/paddleOcr'
import type { CapsPaddleModelStatus, CapsPaddleProgress } from '../../../shared/ipc'
import type { PaddleOcrConfig } from '../../ai/capabilitySettings'

function formatBytes(bytes: number): string {
  if (!bytes) return '0 MB'
  if (bytes >= 1024 ** 3) return `${(bytes / 1024 ** 3).toFixed(1)} GB`
  return `${Math.max(1, Math.round(bytes / 1024 ** 2))} MB`
}

export function PaddleOcrPanel({
  value,
  onChange,
  onToast,
}: {
  value?: PaddleOcrConfig
  onChange: (patch: Partial<PaddleOcrConfig>) => void
  onToast: (msg: string) => void
}) {
  const desktop = isElectron()
  const [status, setStatus] = useState<CapsPaddleModelStatus | null>(null)
  const [progress, setProgress] = useState<CapsPaddleProgress | null>(null)
  const [busy, setBusy] = useState(false)
  const [serviceBusy, setServiceBusy] = useState(false)
  const [error, setError] = useState('')
  /** Save the draft directory only before download completes; after persistence, value.modelDir wins, so 'directory chosen but not finished' does not count as enabled */
  const [draftDir, setDraftDir] = useState('')
  const dirRef = useRef(value?.modelDir ?? '')
  /** busy is mirrored to a ref too: the polling callback uses it to decide whether this completion should pop a notice, not relying on the old closure value */
  const busyRef = useRef(false)
  const sawDownloadRef = useRef(false)
  const announcedRef = useRef(false)
  const cancelRequestedRef = useRef(false)

  /**
   * In dev mode, when the renderer hot-reloads and preload is not rebuilt, the old bridge
   * has no caps.paddle. Treat it as an optional capability here: show an actionable hint
   * instead of crashing the whole settings page.
   */
  const caps = desktop ? native().caps : undefined
  const paddleApi: ReturnType<typeof native>['caps']['paddle'] | undefined = caps?.paddle
  const bridgeMissing = desktop && !paddleApi

  const dir = draftDir || value?.downloadDir?.trim() || value?.modelDir?.trim() || ''
  const baseUrl = value?.baseUrl?.trim() || PADDLE_OCR_DEFAULT_BASE_URL
  const model = value?.model?.trim() || PADDLE_OCR_SERVED_MODEL

  const rememberDir = (nextDir: string): void => {
    dirRef.current = nextDir
    setDraftDir(nextDir)
    // In one-click mode the service port / model name are fixed by the app, avoiding a mismatch like app on 8111 but OCR requesting 8112.
    onChange({ modelDir: nextDir, downloadDir: '', baseUrl: PADDLE_OCR_DEFAULT_BASE_URL, model: PADDLE_OCR_SERVED_MODEL })
  }

  /**
   * Merge the main process's status into the panel state. Key point: the download task is
   * owned by the main process; the panel is only an observer. On mount, a non-empty
   * status.download restores progress; the background download counts as finished and the
   * directory persists only when polling finds the download gone and it is installed.
   */
  const applyStatus = (next: CapsPaddleModelStatus, targetDir: string, announce: boolean): void => {
    if (!targetDir) return
    const active = next.download && next.download.dir === targetDir ? next.download : null
    if (active) {
      busyRef.current = true
      sawDownloadRef.current = true
      announcedRef.current = false
      setBusy(true)
      setProgress(active)
      setError('')
      return
    }
    if (busyRef.current) {
      if (next.installed && next.runtime?.installed) {
        busyRef.current = false
        sawDownloadRef.current = false
        setBusy(false)
        setProgress(null)
        rememberDir(targetDir)
        if (!announcedRef.current) {
          announcedRef.current = true
          if (announce) onToast(t('PaddleOCR-VL-1.8 已安装，本地 OCR 服务已启动'))
        }
        return
      }
      if (sawDownloadRef.current) {
        // The task disappeared from status but the model is not finished: either the user cancelled, or the main process failed.
        busyRef.current = false
        sawDownloadRef.current = false
        setBusy(false)
        setProgress(null)
        if (cancelRequestedRef.current) {
          cancelRequestedRef.current = false
          if (announce) onToast(t('已取消下载'))
        } else {
          setError(next.downloadError || t('下载已中断，请重试'))
          return
        }
      }
    }
    if (next.downloadError && !next.download) setError(next.downloadError)
    if (
      !busyRef.current &&
      !next.download &&
      next.installed &&
      next.runtime?.installed &&
      targetDir !== (value?.modelDir?.trim() ?? '')
    ) {
      // The background task finished while the settings page was closed: on reopen, convert the directory from downloadDir to modelDir,
      // otherwise the files are ready but the capability config still sits at 'no model directory selected'.
      rememberDir(targetDir)
    }
  }
  const applyStatusRef = useRef(applyStatus)
  applyStatusRef.current = applyStatus

  // Read once on mount / directory switch: if the background is still downloading, restore busy and progress here.
  useEffect(() => {
    dirRef.current = dir
    if (!desktop || !dir) {
      setStatus(null)
      return
    }
    if (!paddleApi) {
      setStatus(null)
      return
    }
    let alive = true
    void paddleApi
      .status(dir)
      .then((next) => {
        if (!alive) return
        setStatus(next)
        applyStatusRef.current(next, dir, false)
      })
      .catch(() => {
        if (alive) setStatus(null)
      })
    return () => {
      alive = false
    }
  }, [desktop, dir, bridgeMissing])

  useEffect(() => {
    if (!desktop || !paddleApi) return
    return paddleApi.onProgress((next) => {
      if (!dirRef.current || next.dir === dirRef.current) {
        setProgress(next)
        // Progress broadcasts may arrive before the first status (especially on remount); connect busy here too.
        if (next.percent < 100) {
          busyRef.current = true
          sawDownloadRef.current = true
          setBusy(true)
        }
      }
    })
  }, [desktop, bridgeMissing])

  // Poll status during download: leaving the settings page and coming back, or missing one progress broadcast, still closes up.
  useEffect(() => {
    if (!desktop || !paddleApi || !busy || !dir) return
    let alive = true
    const timer = setInterval(() => {
      void paddleApi
        .status(dir)
        .then((next) => {
          if (!alive) return
          setStatus(next)
          applyStatusRef.current(next, dir, true)
        })
        .catch(() => {})
    }, 1000)
    return () => {
      alive = false
      clearInterval(timer)
    }
  }, [busy, desktop, dir, bridgeMissing])

  const download = async (nextDir: string): Promise<void> => {
    if (!paddleApi) {
      setError(t('Paddle 下载桥未加载：请完全退出应用后重开；开发模式请重启 npm run dev'))
      return
    }
    setError('')
    // Write the directory into the config first: after leaving the settings page mid-download, remounting can still find the background task by this directory.
    // Note: do not write modelDir here — only once truly installed does it count as the current model directory.
    onChange({ downloadDir: nextDir, baseUrl: PADDLE_OCR_DEFAULT_BASE_URL, model: PADDLE_OCR_SERVED_MODEL })
    busyRef.current = true
    sawDownloadRef.current = true
    announcedRef.current = false
    cancelRequestedRef.current = false
    setBusy(true)
    setProgress({
      dir: nextDir,
      file: '',
      received: 0,
      total: PADDLE_OCR_TOTAL_BYTES,
      percent: 0,
      note: t('准备安装模型与运行环境'),
    })
    try {
      const res = await paddleApi.download(nextDir)
      if (res.status) {
        setStatus(res.status)
        if (res.status.installed) rememberDir(nextDir)
      }
      if (!res.ok) {
        if (res.error === '已取消下载') {
          onToast(t('已取消下载'))
          return
        }
        setError(res.error || t('安装失败'))
        return
      }
      rememberDir(nextDir)
      if (!announcedRef.current) {
        announcedRef.current = true
        onToast(t('PaddleOCR-VL-1.8 已安装，本地 OCR 服务已启动'))
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : t('安装失败'))
    } finally {
      busyRef.current = false
      sawDownloadRef.current = false
      setBusy(false)
    }
  }

  const cancelDownload = async (): Promise<void> => {
    if (!paddleApi) return
    cancelRequestedRef.current = true
    try {
      const canceled = await paddleApi.cancel()
      if (!canceled) {
        cancelRequestedRef.current = false
        onToast(t('下载已结束'))
        return
      }
      onToast(t('正在取消下载…'))
    } catch (err) {
      cancelRequestedRef.current = false
      setError(err instanceof Error ? err.message : t('取消下载失败'))
    }
  }

  const startService = async (): Promise<void> => {
    if (!paddleApi || !dir) return
    setError('')
    // In one-click mode port and model name are fixed by the app; manually edited addresses in old config are pulled back to defaults here, avoiding starting 8111 but requesting 8112.
    onChange({ baseUrl: PADDLE_OCR_DEFAULT_BASE_URL, model: PADDLE_OCR_SERVED_MODEL })
    setServiceBusy(true)
    try {
      const res = await paddleApi.start(dir)
      if (res.status) setStatus(res.status)
      if (!res.ok) {
        setError(res.error || t('本地 OCR 服务启动失败'))
        return
      }
      onToast(t('本地 OCR 服务已启动'))
    } catch (err) {
      setError(err instanceof Error ? err.message : t('本地 OCR 服务启动失败'))
    } finally {
      setServiceBusy(false)
    }
  }

  const stopService = async (): Promise<void> => {
    if (!paddleApi) return
    setServiceBusy(true)
    try {
      const res = await paddleApi.stop()
      if (res.status) setStatus(res.status)
      else if (dir) setStatus(await paddleApi.status(dir))
      if (!res.ok) setError(res.error || t('停止本地 OCR 服务失败'))
    } catch (err) {
      setError(err instanceof Error ? err.message : t('停止本地 OCR 服务失败'))
    } finally {
      setServiceBusy(false)
    }
  }

  const chooseAndDownload = async (): Promise<void> => {
    if (!desktop) return
    if (!paddleApi) {
      setError(t('Paddle 下载桥未加载：请完全退出应用后重开；开发模式请重启 npm run dev'))
      return
    }
    setError('')
    try {
      // Stop the old directory's service before switching directories, so the new directory does not finish installed while still connected to the old model.
      if (status?.service?.state === 'running') await paddleApi.stop()
      const picked = await paddleApi.pickDir()
      if (picked.canceled || !picked.dir) return
      setDraftDir(picked.dir)
      dirRef.current = picked.dir
      await download(picked.dir)
    } catch (err) {
      setError(err instanceof Error ? err.message : t('无法打开目录选择器'))
    }
  }

  const percent = busy
    ? progress?.percent ?? 0
    : status?.totalBytes
      ? Math.min(100, Math.round((status.bytes / status.totalBytes) * 100))
      : 0
  const installed = status?.installed === true
  const runtimeInstalled = status?.runtime?.installed === true
  const ready = installed && runtimeInstalled
  const running = status?.service?.state === 'running'
  const serviceError = status?.service?.error?.trim() || ''
  const runtimeLabel = status?.runtime?.kind === 'vulkan' ? t('GPU (Vulkan)') : status?.runtime?.kind === 'cpu' ? 'CPU' : ''

  return (
    <div className="mt-3 border-t border-line/50 pt-2.5">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="flex items-center gap-1.5 text-[11.5px] font-semibold text-ink-strong">
            {ready ? (
              <CheckCircle2 size={13} className="text-seal" />
            ) : (
              <Download size={13} className="text-ink-soft" />
            )}
            <span>{t('本地安装')}</span>
            <span className="rounded bg-line/60 px-1.5 py-px text-[10px] font-normal text-ink-soft">
              {running ? t('运行中') : ready ? t('已就绪') : installed ? t('待装运行环境') : t('未安装')}
            </span>
          </div>
          <div className="mt-1 max-w-[460px] truncate font-mono text-[10.5px] text-ink-faint" title={dir || undefined}>
            {dir || t('尚未选择安装位置')}
          </div>
          <div className="mt-1 text-[10.5px] text-ink-faint">
            {t('模型 {0} + 运行环境 {1}；只需选目录，应用自动下载和启动。', formatBytes(PADDLE_OCR_TOTAL_BYTES), formatBytes(PADDLE_RUNTIME_TOTAL_BYTES))}
            {status && !installed && status.bytes > 0 ? ` ${t('已完成')} ${percent}%` : ''}
          </div>
          <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-[10.5px]">
            <span className={installed ? 'text-seal' : 'text-ink-faint'}>
              {t('模型')} {installed ? '✓' : t('未安装')}
            </span>
            <span className={runtimeInstalled ? 'text-seal' : 'text-ink-faint'}>
              {t('运行环境')} {runtimeInstalled ? runtimeLabel || '✓' : t('未安装')}
            </span>
            <span className={running ? 'text-seal' : 'text-ink-faint'}>
              {t('服务')} {running ? t('运行中') : t('已停止')}
            </span>
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-1.5">
          {busy ? (
            <button
              type="button"
              onClick={() => void cancelDownload()}
              className="inline-flex items-center gap-1 rounded-md border border-line bg-card px-2 py-1 text-[11px] text-ink-soft transition hover:border-seal/40 hover:text-seal"
            >
              <X size={12} />
              {t('取消')}
            </button>
          ) : running ? (
            <button
              type="button"
              disabled={!desktop || bridgeMissing || serviceBusy}
              onClick={() => void stopService()}
              className="inline-flex items-center gap-1 rounded-md border border-line bg-card px-2 py-1 text-[11px] text-ink-soft transition hover:border-warn/40 hover:text-warn-deep disabled:opacity-50"
            >
              <Square size={11} />
              {serviceBusy ? t('停止中…') : t('停止服务')}
            </button>
          ) : ready ? (
            <button
              type="button"
              disabled={!desktop || bridgeMissing || serviceBusy}
              onClick={() => void startService()}
              className="inline-flex items-center gap-1 rounded-md bg-seal px-2 py-1 text-[11px] font-medium text-white transition hover:bg-seal-deep disabled:cursor-not-allowed disabled:opacity-50"
            >
              <Play size={12} />
              {serviceBusy ? t('启动中…') : t('启动本地服务')}
            </button>
          ) : (
            <button
              type="button"
              disabled={!desktop || bridgeMissing}
              onClick={() => (dir ? void download(dir) : void chooseAndDownload())}
              className="inline-flex items-center gap-1 rounded-md bg-seal px-2 py-1 text-[11px] font-medium text-white transition hover:bg-seal-deep disabled:cursor-not-allowed disabled:opacity-50"
            >
              {desktop ? <Download size={12} /> : <FolderOpen size={12} />}
              {dir ? (installed ? t('安装运行环境') : t('继续安装')) : t('选择位置并一键安装')}
            </button>
          )}
          {dir && !busy && !serviceBusy && (
            <button
              type="button"
              disabled={!desktop || bridgeMissing}
              onClick={() => void chooseAndDownload()}
              className="rounded-md border border-line bg-card px-2 py-1 text-[11px] text-ink-soft transition hover:border-seal/40 hover:text-seal disabled:opacity-50"
            >
              {t('换目录')}
            </button>
          )}
        </div>
      </div>

      {(busy || (status && !installed && status.bytes > 0)) && (
        <div className="mt-2">
          <div className="h-1.5 overflow-hidden rounded-full bg-line/60">
            <div className="h-full rounded-full bg-seal transition-[width] duration-300" style={{ width: `${percent}%` }} />
          </div>
          {progress?.note && <div className="mt-1 text-[10px] text-ink-faint">{progress.note}</div>}
        </div>
      )}

      {bridgeMissing && (
        <div className="mt-2 flex items-center gap-1.5 rounded-md border border-warn/30 bg-warn/[0.05] px-2 py-1.5 text-[10.5px] text-warn-deep">
          <AlertCircle size={12} className="shrink-0" />
          <span className="min-w-0 break-words">
            {t('Paddle 下载桥未加载：请完全退出应用后重开；开发模式请重启 npm run dev。')}
          </span>
        </div>
      )}
      {!desktop && (
        <div className="mt-2 flex items-center gap-1.5 text-[10.5px] text-ink-faint">
          <AlertCircle size={12} />
          {t('一键安装只在桌面端可用。')}
        </div>
      )}
      {error && (
        <div className="mt-2 flex items-center gap-1.5 rounded-md border border-warn/30 bg-warn/[0.05] px-2 py-1.5 text-[10.5px] text-warn-deep">
          <AlertCircle size={12} className="shrink-0" />
          <span className="min-w-0 break-words">{error}</span>
        </div>
      )}
      {!error && serviceError && !running && (
        <div className="mt-2 flex items-center gap-1.5 rounded-md border border-warn/30 bg-warn/[0.05] px-2 py-1.5 text-[10.5px] text-warn-deep">
          <AlertCircle size={12} className="shrink-0" />
          <span className="min-w-0 break-words">{serviceError}</span>
        </div>
      )}

      <div className="mt-2 flex items-start gap-1.5 text-[10px] leading-relaxed text-ink-faint">
        <Info size={11} className="mt-0.5 shrink-0" />
        <span>
          {t('应用会自动下载模型和 llama.cpp 运行环境并启动本地服务；服务地址 {0}、模型名 {1} 均已自动填好，无需手动配置。', baseUrl, model)}
        </span>
      </div>
    </div>
  )
}
