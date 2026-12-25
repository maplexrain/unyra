/**
 * Settings → Performance: full-chain performance monitoring and real-time bottleneck diagnosis
 * dashboard.
 *
 * Owns:
 * 1. Real-time monitoring of core metrics (FPS, JS heap memory, active DOM node count,
 *    continuous runtime);
 * 2. Deep tracking of core causes that may cause jank (VFS batch smoothing, structure-canvas
 *    viewport clipping, resident-tab DOM stacking, cache pool);
 * 3. One-click rescue and optimization tools (release resident DOM, clear cache pool, force
 *    reclaim).
 */

import { useEffect, useRef, useState } from 'react'
import {
  Activity,
  AlertTriangle,
  Boxes,
  Clock,
  Cpu,
  Layers,
  MemoryStick,
  RefreshCw,
  Sparkles,
  Trash2,
  Zap,
} from 'lucide-react'
import { pane } from '../Pane'
import { t } from '../../i18n'
import { getVfsSyncStats } from '../../vfs'
import { vfsBus } from '../../vfs/bus'
import { getCanvasPerfStats } from '../learn/structure/StructureCanvas'
import { clearResidentTabs, getResidentStats } from '../../learn/resident'
import { clearCodeBlockCache } from '../../lib/codeHighlight'

// Startup timestamp marker
const BOOT_TIME = Date.now()

interface MemoryInfo {
  usedMb: number
  totalMb: number
  limitMb: number
  percent: number
}

function readMemoryInfo(): MemoryInfo | null {
  if (typeof window === 'undefined') return null
  const perf = window.performance as unknown as {
    memory?: {
      usedJSHeapSize: number
      totalJSHeapSize: number
      jsHeapSizeLimit: number
    }
  }
  if (!perf?.memory) return null
  const { usedJSHeapSize, totalJSHeapSize, jsHeapSizeLimit } = perf.memory
  const toMb = (b: number) => Math.round((b / (1024 * 1024)) * 10) / 10
  const usedMb = toMb(usedJSHeapSize)
  const totalMb = toMb(totalJSHeapSize)
  const limitMb = toMb(jsHeapSizeLimit)
  const percent = limitMb > 0 ? Math.round((usedJSHeapSize / jsHeapSizeLimit) * 100) : 0
  return { usedMb, totalMb, limitMb, percent }
}

function formatDuration(ms: number): string {
  const sec = Math.floor(ms / 1000)
  const hours = Math.floor(sec / 3600)
  const minutes = Math.floor((sec % 3600) / 60)
  if (hours > 0) {
    return t('{0} h {1} min', hours, minutes)
  }
  return t('{0} min {1} s', minutes, sec % 60)
}

export function PerformancePanel({ onToast }: { onToast: (msg: string) => void }) {
  const [fps, setFps] = useState(60)
  const [domCount, setDomCount] = useState(0)
  const [memory, setMemory] = useState<MemoryInfo | null>(null)
  const [uptimeStr, setUptimeStr] = useState('')
  const [vfsStats, setVfsStats] = useState(() => getVfsSyncStats())
  const [canvasStats, setCanvasStats] = useState(() => getCanvasPerfStats())
  const [residentStats, setResidentStats] = useState(() => getResidentStats())
  const [vfsCacheStats, setVfsCacheStats] = useState(() => vfsBus.getCacheStats())

  // FPS sample frame count
  const frameCountRef = useRef(0)
  const lastFpsTimeRef = useRef(performance.now())

  useEffect(() => {
    let animId: number
    const loop = (now: number) => {
      frameCountRef.current += 1
      if (now - lastFpsTimeRef.current >= 1000) {
        const delta = (now - lastFpsTimeRef.current) / 1000
        const calculatedFps = Math.min(60, Math.round(frameCountRef.current / delta))
        setFps(calculatedFps)
        frameCountRef.current = 0
        lastFpsTimeRef.current = now
      }
      animId = requestAnimationFrame(loop)
    }
    animId = requestAnimationFrame(loop)
    return () => cancelAnimationFrame(animId)
  }, [])

  // 1-second periodic refresh of combined metrics
  useEffect(() => {
    const updateMetrics = () => {
      if (typeof document !== 'undefined') {
        setDomCount(document.getElementsByTagName('*').length)
      }
      setMemory(readMemoryInfo())
      setUptimeStr(formatDuration(Date.now() - BOOT_TIME))
      setVfsStats(getVfsSyncStats())
      setCanvasStats(getCanvasPerfStats())
      setResidentStats(getResidentStats())
      setVfsCacheStats(vfsBus.getCacheStats())
    }

    updateMetrics()
    const timer = setInterval(updateMetrics, 1000)
    return () => clearInterval(timer)
  }, [])

  // One-click release of resident tab DOM
  const handleClearResidentTabs = () => {
    clearResidentTabs()
    setResidentStats(getResidentStats())
    onToast(t('Released background tabs and reclaimed hidden DOM nodes'))
  }

  // One-click clear of memory cache
  const handleClearCaches = () => {
    clearCodeBlockCache()
    vfsBus.clearAllCache()
    setVfsCacheStats(vfsBus.getCacheStats())
    onToast(t('Cleared syntax highlight and VFS memory caches'))
  }

  // Soft reload
  const handleReload = () => {
    if (typeof window !== 'undefined') {
      window.location.reload()
    }
  }

  // Health evaluation state
  const fpsStatus = fps >= 50 ? 'good' : fps >= 30 ? 'warn' : 'bad'
  const domStatus = domCount < 4000 ? 'good' : domCount < 8000 ? 'warn' : 'bad'
  const memStatus = !memory ? 'good' : memory.percent < 60 ? 'good' : memory.percent < 85 ? 'warn' : 'bad'

  return (
    <div className={pane(5, true)}>
      {/* Top real-time health radar card */}
      <section className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        {/* 1. FPS real-time frame rate */}
        <div className="flex flex-col border-t border-line/50 pt-3">
          <div className="flex items-center justify-between text-ink-soft">
            <span className="text-[12px] font-medium">{t('Live FPS')}</span>
            <Activity
              size={15}
              className={
                fpsStatus === 'good' ? 'text-ok-deep' : fpsStatus === 'warn' ? 'text-amber-500' : 'text-red-500'
              }
            />
          </div>
          <div className="mt-2 flex items-baseline gap-1.5">
            <span className="text-[26px] font-bold tracking-tight text-ink-strong">{fps}</span>
            <span className="text-[11px] text-ink-faint">FPS</span>
          </div>
          <div className="mt-1 flex items-center gap-1 text-[11px]">
            <span
              className={`h-1.5 w-1.5 rounded-full ${
                fpsStatus === 'good' ? 'bg-ok-deep' : fpsStatus === 'warn' ? 'bg-amber-500' : 'bg-red-500'
              }`}
            />
            <span className="text-ink-faint">
              {fpsStatus === 'good' ? t('Smooth') : fpsStatus === 'warn' ? t('Occasional drops') : t('Noticeable lag')}
            </span>
          </div>
        </div>

        {/* 2. JS heap memory */}
        <div className="flex flex-col border-t border-line/50 pt-3">
          <div className="flex items-center justify-between text-ink-soft">
            <span className="text-[12px] font-medium">{t('JS heap memory')}</span>
            <MemoryStick
              size={15}
              className={
                memStatus === 'good' ? 'text-ok-deep' : memStatus === 'warn' ? 'text-amber-500' : 'text-red-500'
              }
            />
          </div>
          <div className="mt-2 flex items-baseline gap-1.5">
            <span className="text-[26px] font-bold tracking-tight text-ink-strong">
              {memory ? `${memory.usedMb}` : '—'}
            </span>
            <span className="text-[11px] text-ink-faint">MB</span>
          </div>
          <div className="mt-1 flex items-center gap-1.5">
            <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-paper-deep">
              <div
                className={`h-full rounded-full transition-all duration-300 ${
                  memStatus === 'good' ? 'bg-ok-deep' : memStatus === 'warn' ? 'bg-amber-500' : 'bg-red-500'
                }`}
                style={{ width: `${Math.min(100, memory?.percent ?? 0)}%` }}
              />
            </div>
            <span className="text-[10px] text-ink-faint">{memory ? `${memory.percent}%` : ''}</span>
          </div>
        </div>

        {/* 3. Active DOM node count */}
        <div className="flex flex-col border-t border-line/50 pt-3">
          <div className="flex items-center justify-between text-ink-soft">
            <span className="text-[12px] font-medium">{t('Total DOM nodes')}</span>
            <Layers
              size={15}
              className={
                domStatus === 'good' ? 'text-ok-deep' : domStatus === 'warn' ? 'text-amber-500' : 'text-red-500'
              }
            />
          </div>
          <div className="mt-2 flex items-baseline gap-1.5">
            <span className="text-[26px] font-bold tracking-tight text-ink-strong">{domCount.toLocaleString()}</span>
            <span className="text-[11px] text-ink-faint">{t('items')}</span>
          </div>
          <div className="mt-1 flex items-center gap-1 text-[11px]">
            <span
              className={`h-1.5 w-1.5 rounded-full ${
                domStatus === 'good' ? 'bg-ok-deep' : domStatus === 'warn' ? 'bg-amber-500' : 'bg-red-500'
              }`}
            />
            <span className="text-ink-faint">
              {domStatus === 'good' ? t('Tree healthy') : domStatus === 'warn' ? t('Many DOM nodes') : t('DOM overloaded')}
            </span>
          </div>
        </div>

        {/* 4. Continuous uptime */}
        <div className="flex flex-col border-t border-line/50 pt-3">
          <div className="flex items-center justify-between text-ink-soft">
            <span className="text-[12px] font-medium">{t('Uptime')}</span>
            <Clock size={15} className="text-seal" />
          </div>
          <div className="mt-2.5 text-[15px] font-bold tracking-tight text-ink-strong truncate" title={uptimeStr}>
            {uptimeStr || t('Just started')}
          </div>
          <div className="mt-1.5 text-[11px] text-ink-faint">
            {Date.now() - BOOT_TIME > 3 * 3600 * 1000 ? (
              <span className="text-amber-600 flex items-center gap-1">
                <AlertTriangle size={12} />
                {t('Long uptime; periodic cleanup recommended')}
              </span>
            ) : (
              t('Healthy')
            )}
          </div>
        </div>
      </section>

      {/* Deep monitor board for core jank causes */}
      <section className="flex flex-col gap-3 border-t border-line/60 pt-4">
        <h3 className="text-[14px] font-bold text-ink-strong flex items-center gap-2">
          <Zap size={16} className="text-seal" />
          {t('Deep lag diagnostics')}
        </h3>

        <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2">
          {/* A. VFS file events and micro-batch peak smoothing */}
          <div className="flex flex-col justify-between border-t border-line/50 pt-3">
            <div>
              <div className="flex items-center justify-between">
                <span className="text-[12.5px] font-semibold text-ink-strong flex items-center gap-1.5">
                  <Cpu size={14} className="text-seal" />
                  {t('VFS reactive bus scheduling')}
                </span>
                <span className="rounded-full bg-seal/10 px-2 py-0.5 text-[10.5px] font-medium text-seal">
                  {t('Micro-batching enabled')}
                </span>
              </div>
            </div>
            <div className="mt-3 grid grid-cols-3 gap-2 border-t border-line/60 pt-2.5 text-center">
              <div>
                <div className="text-[10px] text-ink-faint">{t('Total file events')}</div>
                <div className="text-[13px] font-bold text-ink-strong">{vfsStats.totalEvents}</div>
              </div>
              <div>
                <div className="text-[10px] text-ink-faint">{t('Aggregated batches')}</div>
                <div className="text-[13px] font-bold text-ink-strong">{vfsStats.totalBatches}</div>
              </div>
              <div>
                <div className="text-[10px] text-ink-faint">{t('Peak absorption')}</div>
                <div className="text-[13px] font-bold text-ok-deep">
                  {vfsStats.totalEvents > 0
                    ? `${Math.round((vfsStats.coalescedCount / vfsStats.totalEvents) * 100)}%`
                    : '100%'}
                </div>
              </div>
            </div>
          </div>

          {/* B. Structure canvas viewport culling state */}
          <div className="flex flex-col justify-between border-t border-line/50 pt-3">
            <div>
              <div className="flex items-center justify-between">
                <span className="text-[12.5px] font-semibold text-ink-strong flex items-center gap-1.5">
                  <Boxes size={14} className="text-seal" />
                  {t('Structure canvas viewport culling')}
                </span>
                <span className="rounded-full bg-ok-deep/10 px-2 py-0.5 text-[10.5px] font-medium text-ok-deep">
                  {t('Viewport virtualization enabled')}
                </span>
              </div>
            </div>
            <div className="mt-3 grid grid-cols-3 gap-2 border-t border-line/60 pt-2.5 text-center">
              <div>
                <div className="text-[10px] text-ink-faint">{t('Total graph cards')}</div>
                <div className="text-[13px] font-bold text-ink-strong">{canvasStats.totalCards}</div>
              </div>
              <div>
                <div className="text-[10px] text-ink-faint">{t('In viewport')}</div>
                <div className="text-[13px] font-bold text-seal">{canvasStats.visibleCards}</div>
              </div>
              <div>
                <div className="text-[10px] text-ink-faint">{t('Culled off-screen')}</div>
                <div className="text-[13px] font-bold text-ink-soft">
                  {Math.max(0, canvasStats.totalCards - canvasStats.visibleCards)}
                </div>
              </div>
            </div>
          </div>

          {/* C. Resident tab load monitor */}
          <div className="flex flex-col justify-between border-t border-line/50 pt-3">
            <div>
              <div className="flex items-center justify-between">
                <span className="text-[12.5px] font-semibold text-ink-strong flex items-center gap-1.5">
                  <Layers size={14} className="text-seal" />
                  {t('Persistent tab DOM load')}
                </span>
                <span className="text-[11px] text-ink-faint">
                  {t('Persistent limit: {0}', String(residentStats.max))}
                </span>
              </div>
            </div>
            <div className="mt-3 flex items-center justify-between border-t border-line/60 pt-2.5">
              <span className="text-[11px] text-ink-soft">
                {t('Current persistent count:')} <b className="text-ink-strong">{residentStats.count}</b> / {residentStats.max}
              </span>
              <button
                type="button"
                onClick={handleClearResidentTabs}
                className="flex items-center gap-1 text-[11px] font-medium text-seal transition hover:text-seal-deep cursor-pointer"
              >
                <Trash2 size={12} />
                <span>{t('Release now')}</span>
              </button>
            </div>
          </div>

          {/* D. Global memory cache pool */}
          <div className="flex flex-col justify-between border-t border-line/50 pt-3">
            <div>
              <div className="flex items-center justify-between">
                <span className="text-[12.5px] font-semibold text-ink-strong flex items-center gap-1.5">
                  <MemoryStick size={14} className="text-seal" />
                  {t('Memory cache pool')}
                </span>
                <span className="text-[10.5px] text-ink-faint">
                  {t('Limit {0} entries (LRU)', String(vfsCacheStats.maxEntries))}
                </span>
              </div>
            </div>
            <div className="mt-3 flex items-center justify-between border-t border-line/60 pt-2.5">
              <span className="text-[11px] text-ink-soft">
                {t('VFS cache:')}{' '}
                <b className="text-ink-strong">
                  {vfsCacheStats.dataCount + vfsCacheStats.rawCount}
                </b>{' '}
                {t('items')}
              </span>
              <button
                type="button"
                onClick={handleClearCaches}
                className="flex items-center gap-1 text-[11px] font-medium text-seal transition hover:text-seal-deep cursor-pointer"
              >
                <Trash2 size={12} />
                <span>{t('Clear cache')}</span>
              </button>
            </div>
          </div>
        </div>
      </section>

      {/* Performance first-aid and quick-recovery toolbox */}
      <section className="flex flex-col gap-3 border-t border-line/60 pt-4">
        <h3 className="text-[14px] font-bold text-ink-strong flex items-center gap-2">
          <Sparkles size={16} className="text-seal" />
          {t('Performance recovery toolbox')}
        </h3>

        <div className="flex flex-wrap items-center gap-3">
          <button
            type="button"
            onClick={handleClearResidentTabs}
            className="flex items-center gap-1.5 text-[12px] font-medium text-ink transition hover:text-seal cursor-pointer"
          >
            <Layers size={14} />
            <span>{t('Release background tabs now')}</span>
          </button>

          <button
            type="button"
            onClick={handleClearCaches}
            className="flex items-center gap-1.5 text-[12px] font-medium text-ink transition hover:text-seal cursor-pointer"
          >
            <Trash2 size={14} />
            <span>{t('Deep-clean memory caches')}</span>
          </button>

          <button
            type="button"
            onClick={handleReload}
            className="flex items-center gap-1.5 text-[12px] font-medium text-ink transition hover:text-seal cursor-pointer"
          >
            <RefreshCw size={14} />
            <span>{t('Soft reload renderer')}</span>
          </button>
        </div>
      </section>
    </div>
  )
}
