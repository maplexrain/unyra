/**
 * PDF 文件只读预览组件（PdfDocView）
 *
 * 核心设计：
 * 1. 采用 pdfjs-dist 高清矢量栅格化渲染，支持视网膜/高分屏（devicePixelRatio）清晰渲染；
 * 2. 连续滚动页面视图，配备顶部浮动工具条：页码指示器、翻页、放大、缩小、重置、自适应与**查找**；
 * 3. 严格只读（不支持编辑），无任何源码/编辑切换入口；
 * 4. 遵循全局直角规范（rounded-none）。
 *
 * 滚动性能架构（2026-11-14 性能批次定稿，每一条都对应一次真实卡顿）：
 * - **currentPage 单一写者**：页码只由 onScroll 经 PdfPageMetrics（基准高度前缀和
 *   表，见 learn/pdfOffsets）推导——旧做法 onScroll 估算页码与 IntersectionObserver
 *   精确页码两个写者打架，对不上号时 ±2 活跃窗口抖动，页面反复挂载/卸载（每次挂载
 *   都是一轮全分辨率重渲染）。观察器现在只负责**触发**渲染与文字提取，不写页码；
 * - **两级观察器分级预取**：1000px 观察器管画布渲染（便宜，提前两屏做）与矢量文本
 *   提取（pdf.js worker，也便宜）；300px 观察器才放行 **OCR**（昂贵：主进程一页吃
 *   几秒全核 CPU）——纯预取页永远不触发 OCR，快速滚动不再被 OCR 拖住；
 * - **窗口元素 memo**：滚动列表按 [winStart, winEnd] 记忆化，页码在窗口内变化时
 *   直接复用上一次的 element 数组，千页文档的列表 diff 成本趋近于零；
 * - **基準尺寸跨 zoom 复用**：页面量测上报 scale=1 基准尺寸（缩放只乘系数），
 *   占位与换算表口径一致，混合页面尺寸不再高度跳变。
 *
 * 2026-12-04 的改动：绝对路径优先走 `moji-pdf://` 流式读取（Range + 不再把整份文件
 * 读成 base64），失败才退回原来的两条字节通道；单页组件拆到 PdfPageItem，
 * 文字层换成 pdf.js 官方 TextLayer，并新增文档内查找。
 */

import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  ChevronLeft,
  ChevronRight,
  FileText,
  Loader2,
  Maximize2,
  Search,
  TriangleAlert,
  ZoomIn,
  ZoomOut,
} from 'lucide-react'
import { PdfOcrBanner } from './PdfOcrBanner'
import { usePdfZoomHud } from './usePdfZoomHud'
import { capsOcrOn, subscribeCapabilities } from '../../../lib/capabilities'
import { bumpDocOcrEpoch, docOcrEpoch } from '../../../lib/capsCache'
import { PdfContextMenu, type PdfMenuState } from './PdfContextMenu'
import { OcrDebugOverlay } from './OcrDebugOverlay'
import { usePdfExplain } from './PdfExplain'
import type { PDFDocumentProxy } from 'pdfjs-dist'
import { loadPdfjs, pdfDocumentOptions } from '../../../learn/pdfRender'
import { PdfPageMetrics, type PdfPageSize } from '../../../learn/pdfOffsets'
import { readLocalMediaFile } from '../../../lib/localFiles'
import { readUserBinary, userAbsPrefix } from '../../../lib/storage'
import { isElectron } from '../../../lib/native'
import { absolutePdfPath, pdfDocUrl } from '../../../learn/pdfSource'
import { fileNameOf } from '../../../learn/tabs'
import { t } from '../../../i18n'
import { PdfPageItem, PdfPagePlaceholder } from './PdfPageItem'
import { PdfFindBar } from './PdfFindBar'
import { usePdfFind } from './usePdfFind'

interface Props {
  path: string
  scale?: number
}

/** 连续滚动模式的活跃窗口半宽：当前页 ±2 挂真页，其余全是轻占位 */
const VIRTUAL_OVERSCAN = 2

/**
 * 读取 PDF 字节（协议不可用时的退路）：先试外部文件的媒体通道，再试用户目录相对路径。
 * 返回 null 时带上第一条通道的错误文案，交给调用方展示。
 */
async function readPdfBytes(path: string): Promise<{ bytes: Uint8Array | null; error?: string }> {
  const res = await readLocalMediaFile(path)
  if (res.ok && res.dataUrl) {
    const commaIdx = res.dataUrl.indexOf(',')
    if (commaIdx !== -1) {
      const b64 = res.dataUrl.slice(commaIdx + 1)
      try {
        const binStr = atob(b64)
        const u8 = new Uint8Array(binStr.length)
        for (let i = 0; i < binStr.length; i++) u8[i] = binStr.charCodeAt(i)
        return { bytes: u8 }
      } catch {
        // base64 坏掉就当没读到，继续走第二条通道
      }
    }
  }

  const prefix = userAbsPrefix()?.replace(/\\/g, '/').toLowerCase()
  const normPath = path.replace(/\\/g, '/')
  let rel: string | null = null
  if (prefix && normPath.toLowerCase().startsWith(prefix)) {
    rel = normPath.slice(prefix.length).replace(/^[/]+/, '')
  } else if (!/^[a-zA-Z]:[/\\]|^[/\\]{2}|^\//.test(path)) {
    rel = normPath
  }
  if (rel) {
    const userUrl = await readUserBinary(rel)
    if (userUrl) {
      const commaIdx = userUrl.indexOf(',')
      const b64 = commaIdx !== -1 ? userUrl.slice(commaIdx + 1) : userUrl
      try {
        const binStr = atob(b64)
        const u8 = new Uint8Array(binStr.length)
        for (let i = 0; i < binStr.length; i++) u8[i] = binStr.charCodeAt(i)
        return { bytes: u8 }
      } catch {
        // 同上
      }
    }
  }
  return { bytes: null, error: res.error }
}

export const PdfDocView = memo(function PdfDocView({ path, scale: baseScale = 1.0 }: Props) {
  const [pdfDoc, setPdfDoc] = useState<PDFDocumentProxy | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [numPages, setNumPages] = useState(0)
  const [currentPage, setCurrentPage] = useState(1)
  const [zoom, setZoom] = useState(1.15 * baseScale)
  const [isEditingPage, setIsEditingPage] = useState(false)
  const [pageInput, setPageInput] = useState('')
  /** 尺寸登记版本号：新页面量测上报时 +1，让占位与换算表拿到精确高度 */
  const [dimsVersion, setDimsVersion] = useState(0)

  const rootRef = useRef<HTMLDivElement | null>(null)
  const scrollRef = useRef<HTMLDivElement | null>(null)
  /** 当前这份文档的 loadingTask：换文件 / 卸载时连 worker 一起收掉 */
  const taskRef = useRef<{ destroy: () => Promise<void> } | null>(null)
  const { toolbar: explainToolbar, layer: explainLayer, explanationsFor, onExplainHover } =
    usePdfExplain({ scrollRef })
  /** 页高换算表（ref 持有，方法本身不触发渲染；变化经 dimsVersion 广播） */
  const pageMetrics = useRef(new PdfPageMetrics())
  const name = fileNameOf(path)
  const find = usePdfFind({ pdfDoc, numPages })

  // 读取并加载 PDF 文件
  useEffect(() => {
    let alive = true
    setLoading(true)
    setError(null)

    /** 认领一份已解析的文档：登记页数、预热第 1 页的基准尺寸 */
    const adopt = (doc: PDFDocumentProxy) => {
      if (!alive) {
        void doc.cleanup().catch(() => {})
        return
      }
      setPdfDoc(doc)
      setNumPages(doc.numPages)
      setLoading(false)
      void (async () => {
        try {
          const p1 = await doc.getPage(1)
          const vp = p1.getViewport({ scale: 1 })
          pageMetrics.current.setFallback({ width: Math.floor(vp.width), height: Math.floor(vp.height) })
        } catch {}
      })()
    }

    void (async () => {
      try {
        const pdfjs = await loadPdfjs()

        // 1. 绝对路径：走 moji-pdf:// 流式读取。Range 让首屏不必等整份文件，
        //    也不再经历 base64 → atob → 再复制 的三次拷贝。
        const abs = absolutePdfPath(path)
        if (abs && isElectron()) {
          try {
            const task = pdfjs.getDocument({ url: pdfDocUrl(abs), ...pdfDocumentOptions() })
            const doc = await task.promise
            if (!alive) {
              void task.destroy().catch(() => {})
              return
            }
            taskRef.current = task
            adopt(doc)
            return
          } catch {
            // 协议没注册 / 路径被拒 / 文档加密：退回字节通道，别把预览直接判死
          }
        }

        // 2. 字节通道（工作区相对路径、非 Electron 环境、或协议被策略挡掉时）
        const { bytes, error: readError } = await readPdfBytes(path)
        if (!alive) return
        if (!bytes || !bytes.byteLength) {
          setError(readError || t('未能读取 PDF 文件内容（文件不存在或内容为空）'))
          setLoading(false)
          return
        }

        const task = pdfjs.getDocument({ data: bytes.slice(), ...pdfDocumentOptions() })
        const doc = await task.promise
        if (!alive) {
          void task.destroy().catch(() => {})
          return
        }
        taskRef.current = task
        adopt(doc)
      } catch (err: unknown) {
        if (!alive) return
        setError(err instanceof Error ? err.message : t('PDF 解析失败，可能已损坏或受密码保护'))
        setLoading(false)
      }
    })()

    return () => {
      alive = false
      // 换文件时把旧的 loadingTask 收掉：worker 与文档对象都不该挂在内存里
      const task = taskRef.current
      taskRef.current = null
      void task?.destroy().catch(() => {})
    }
  }, [path])

  /** 尺寸上报：登记进换算表；新页/尺寸变化才 bump 版本（占位与列表按需重算） */
  const handleDimensions = useCallback((pNum: number, base: PdfPageSize) => {
    if (pageMetrics.current.setBase(pNum, base)) {
      setDimsVersion((v) => v + 1)
    }
  }, [])

  const handleRequireOcr = useCallback(() => {
    setOcrNeeded(true)
    setOcrBannerDismissed(false)
  }, [])

  const scrollToPage = useCallback((pageNum: number) => {
    const p = Math.max(1, Math.min(numPages, pageNum))
    setCurrentPage(p)
    const el = scrollRef.current?.querySelector(`[data-page-number="${p}"]`)
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'start' })
    }
  }, [numPages])

  // 连续滚动模式：**currentPage 的唯一写者**——滚动位置经换算表精确推导页码
  // （观察器只触发渲染与文字提取，不再参与页码写入，窗口不再抖动）
  const handleScroll = useCallback(() => {
    if (!scrollRef.current || numPages === 0) return
    const container = scrollRef.current
    const { scrollTop, clientHeight, scrollHeight } = container

    if (scrollTop + clientHeight >= scrollHeight - 30) {
      setCurrentPage(numPages)
      return
    }

    const page = pageMetrics.current.pageAt(scrollTop + clientHeight * 0.3, zoom, numPages)
    setCurrentPage(Math.max(1, Math.min(numPages, page)))
  }, [numPages, zoom])

  const [ocrBannerDismissed, setOcrBannerDismissed] = useState(false)
  /** 只有真的遇到「没有原生文字、需要 OCR」的页面才请出 OCR 横幅；文字型 PDF 不打扰 */
  const [ocrNeeded, setOcrNeeded] = useState(false)
  const [ocrEnabled, setOcrEnabled] = useState(() => capsOcrOn())
  /** 本文档的 OCR 缓存纪元：右键清缓存 bump 后传给每一页（撤挂贴、清记账、重提取） */
  const [ocrEpoch, setOcrEpoch] = useState(() => docOcrEpoch(path))
  const [contextMenu, setContextMenu] = useState<PdfMenuState | null>(null)
  /** 挂贴文字显隐（右键切换的对齐调试态）：开起来直接看挂贴与画布原文是否对齐 */
  const [showOcrText, setShowOcrText] = useState(false)
  /** 右键「查看本页 OCR 识别详情」打开的诊断浮层（页码在打开时定格） */
  const [inspectPage, setInspectPage] = useState<number | null>(null)
  const handleClearOcrCache = useCallback(() => {
    bumpDocOcrEpoch(path)
    setOcrEpoch(docOcrEpoch(path))
  }, [path])
  useEffect(() => {
    // OCR 接入状态随「设置 → 模型 → 能力接入」变化：订阅 AI 设置（能力的落点在 ai 片）
    return subscribeCapabilities(() => setOcrEnabled(capsOcrOn()))
  }, [])

  const { visible: zoomHud, trigger: triggerZoomHud } = usePdfZoomHud()

  const handleZoom = (delta: number) => {
    setZoom((prev) => Math.max(0.4, Math.min(3.0, Number((prev + delta).toFixed(2)))))
    triggerZoomHud()
  }

  // Ctrl + 鼠标滚轮 / 触控板手势缩放控制（前置 capture 捕获，精准定位当前 PDF 区域）
  useEffect(() => {
    const handleWheel = (e: WheelEvent) => {
      if (!e.ctrlKey && !e.metaKey) return

      const root = rootRef.current
      if (!root) return
      const target = e.target as Node | null
      const inRoot = (target && root.contains(target)) || (e.composedPath && e.composedPath().includes(root))
      if (!inRoot) return

      e.preventDefault()
      e.stopPropagation()

      const delta = -e.deltaY
      if (Math.abs(delta) < 0.5) return

      const unit = e.deltaMode === 1 ? 3 : 100
      const notches = Math.max(-3, Math.min(3, delta / unit))
      const step = Math.abs(notches) >= 0.4 ? (notches > 0 ? 0.1 : -0.1) : Number((notches * 0.1).toFixed(2))
      if (!step) return

      setZoom((prev) => Math.max(0.4, Math.min(3.0, Number((prev + step).toFixed(2)))))
      triggerZoomHud()
    }

    window.addEventListener('wheel', handleWheel, { passive: false, capture: true })
    return () => {
      window.removeEventListener('wheel', handleWheel, { capture: true })
    }
  }, [triggerZoomHud])

  // Ctrl/Cmd + F：焦点在阅读器里（或页面上没有输入框抢焦点）时唤出查找条
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.key.toLowerCase() !== 'f') return
      const root = rootRef.current
      if (!root) return
      const active = document.activeElement
      if (active && active !== document.body && !root.contains(active)) return
      e.preventDefault()
      find.openBar()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [find.openBar])

  // 命中定位：先让那页进入活跃窗口（±2 只挂真页），下一帧再按矩形纵向滚过去
  useEffect(() => {
    const active = find.activeQuad
    if (!active) return
    const container = scrollRef.current
    if (!container) return
    setCurrentPage(active.page)
    const reveal = () => {
      const el = container.querySelector(`[data-page-number="${active.page}"]`) as HTMLElement | null
      if (!el) return
      const pageH = el.offsetHeight || 1
      const target = el.offsetTop + active.quad.y * pageH - container.clientHeight * 0.3
      container.scrollTo({ top: Math.max(0, target), behavior: 'smooth' })
    }
    const raf = requestAnimationFrame(() => requestAnimationFrame(reveal))
    const timer = window.setTimeout(reveal, 120)
    return () => {
      cancelAnimationFrame(raf)
      window.clearTimeout(timer)
    }
  }, [find.activeQuad])

  const handleFitWidth = async () => {
    if (!scrollRef.current || !pdfDoc) return
    const containerWidth = scrollRef.current.clientWidth - 48
    try {
      const firstPage = await pdfDoc.getPage(1)
      const baseVp = firstPage.getViewport({ scale: 1 })
      const targetZoom = Math.max(0.4, Math.min(3.0, containerWidth / baseVp.width))
      setZoom(Number(targetZoom.toFixed(2)))
      triggerZoomHud()
    } catch {
      const targetZoom = Math.max(0.6, Math.min(2.5, containerWidth / 595))
      setZoom(Number(targetZoom.toFixed(2)))
      triggerZoomHud()
    }
  }

  const handlePageInputSubmit = (e: React.FormEvent) => {
    e.preventDefault()
    setIsEditingPage(false)
    const val = parseInt(pageInput.trim(), 10)
    if (!isNaN(val)) {
      scrollToPage(val)
    }
  }

  // 连续滚动模式的页签列表：按活跃窗口 [winStart, winEnd] 记忆化——页码在窗口内
  // 变化时直接复用上一次的 element 数组，React 逐项同一引用即跳过，千页文档的
  // 列表 diff 成本趋近于零（占位尺寸从换算表现取，量过的页永远精确）。
  // 注意在 early return **之前**算好：hook 顺序不允许依赖 loading 分支。
  const winStart = Math.max(1, currentPage - VIRTUAL_OVERSCAN)
  const winEnd = Math.min(numPages, currentPage + VIRTUAL_OVERSCAN)
  const quadsOf = find.quadsOf
  const scrollPages = useMemo(
    () =>
      pdfDoc
        ? Array.from({ length: numPages }, (_, i) => i + 1).map((pageNum) => {
            if (pageNum >= winStart && pageNum <= winEnd) {
              return (
                <PdfPageItem
                  key={`${path}#p${pageNum}`}
                  pdfDoc={pdfDoc}
                  pageNum={pageNum}
                  zoom={zoom}
                  docPath={path}
                  initialBase={pageMetrics.current.sizeOf(pageNum)}
                  onRequireOcr={handleRequireOcr}
                  onDimensions={handleDimensions}
                  ocrEpoch={ocrEpoch}
                  showOcrText={showOcrText}
                  explanations={explanationsFor(pageNum)}
                  onExplainHover={onExplainHover}
                  find={quadsOf(pageNum)}
                />
              )
            }
            const base = pageMetrics.current.sizeOf(pageNum)
            return (
              <PdfPagePlaceholder
                key={`${path}#p${pageNum}#ph`}
                pageNum={pageNum}
                width={Math.floor(base.width * zoom)}
                height={Math.floor(base.height * zoom)}
              />
            )
          })
        : [],
    [numPages, winStart, winEnd, zoom, path, pdfDoc, dimsVersion, handleDimensions, handleRequireOcr, ocrEpoch, showOcrText, explanationsFor, onExplainHover, quadsOf],
  )

  if (loading) {
    return (
      <div className="flex h-full min-h-0 w-full min-w-0 flex-1 flex-col items-center justify-center gap-2.5 bg-paper select-none">
        <Loader2 size={22} className="animate-spin text-seal" />
        <span className="text-[13px] text-ink-soft">{t('正在载入 PDF 文档《{0}》…', name)}</span>
      </div>
    )
  }
  if (error || !pdfDoc) {
    return (
      <div className="flex h-full min-h-0 w-full min-w-0 flex-1 flex-col items-center justify-center gap-2 p-6 text-center bg-paper select-none">
        <TriangleAlert size={26} className="text-warn-deep" />
        <h3 className="text-[14px] font-semibold text-ink-strong">{t('无法预览该 PDF 文件')}</h3>
        <p className="max-w-[420px] text-[12px] leading-relaxed text-ink-faint">{error}</p>
      </div>
    )
  }

  return (
    <div ref={rootRef} className="relative flex h-full min-h-0 w-full min-w-0 flex-1 flex-col bg-card select-none">
      {/* 顶部控制工具条 */}
      <div className="no-print flex h-10 shrink-0 items-center justify-between border-b border-line bg-paper-deep/70 px-4 select-none">
        <div className="flex items-center gap-2 min-w-0">
          <FileText size={15} className="text-rose-500 shrink-0" />
          <span className="truncate text-[12px] font-medium text-ink-strong" title={name}>
            {name}
          </span>
          <span className="text-[11px] text-ink-faint ml-1">
            ({t('只读预览')})
          </span>
        </div>

        {/* 翻页、模式切换与缩放控制器 */}
        <div className="flex items-center gap-1.5 text-[12px] text-ink-soft">
          {explainToolbar}
          <span aria-hidden="true" className="mx-1 h-3.5 w-px bg-line" />
          {/* 上一页 */}
          <button
            type="button"
            disabled={currentPage <= 1}
            onClick={() => scrollToPage(currentPage - 1)}
            title={t('上一页')}
            className="flex h-7 w-7 items-center justify-center rounded-none text-ink-soft hover:text-ink hover:bg-card/70 disabled:opacity-40 transition"
          >
            <ChevronLeft size={15} />
          </button>

          {/* 页码指示器（点击可就地输入页码快速跳转） */}
          {isEditingPage ? (
            <form onSubmit={handlePageInputSubmit} className="inline-flex items-center">
              <input
                autoFocus
                type="number"
                min={1}
                max={numPages}
                value={pageInput}
                onChange={(e) => setPageInput(e.target.value)}
                onBlur={() => setIsEditingPage(false)}
                className="w-12 h-6 px-1 text-center text-xs font-mono border border-seal bg-card text-ink outline-none rounded-none tabular-nums"
              />
              <span className="text-[11px] text-ink-faint ml-1">/ {numPages}</span>
            </form>
          ) : (
            <button
              type="button"
              onClick={() => {
                setPageInput(String(currentPage))
                setIsEditingPage(true)
              }}
              title={t('点击输入页码快速跳转')}
              className="px-1.5 py-0.5 text-[11.5px] tabular-nums text-ink hover:bg-card/70 hover:text-seal transition rounded-none"
            >
              {t('{0} / {1}', currentPage, numPages)}
            </button>
          )}

          {/* 下一页 */}
          <button
            type="button"
            disabled={currentPage >= numPages}
            onClick={() => scrollToPage(currentPage + 1)}
            title={t('下一页')}
            className="flex h-7 w-7 items-center justify-center rounded-none text-ink-soft hover:text-ink hover:bg-card/70 disabled:opacity-40 transition"
          >
            <ChevronRight size={15} />
          </button>

          <span aria-hidden="true" className="mx-1 h-3.5 w-px bg-line" />

          {/* 缩小 */}
          <button
            type="button"
            onClick={() => handleZoom(-0.15)}
            title={t('缩小 (亦可 Ctrl+滚轮)')}
            className="flex h-7 w-7 items-center justify-center rounded-none text-ink-soft hover:bg-card/70 transition"
          >
            <ZoomOut size={14} />
          </button>

          {/* 重置 100% */}
          <button
            type="button"
            onClick={() => setZoom(1.0)}
            title={t('重置为 100%')}
            className="px-1.5 py-0.5 text-[11px] tabular-nums text-ink-soft hover:bg-card/70 rounded-none transition"
          >
            {Math.round(zoom * 100)}%
          </button>

          {/* 放大 */}
          <button
            type="button"
            onClick={() => handleZoom(0.15)}
            title={t('放大 (亦可 Ctrl+滚轮)')}
            className="flex h-7 w-7 items-center justify-center rounded-none text-ink-soft hover:bg-card/70 transition"
          >
            <ZoomIn size={14} />
          </button>

          {/* 自适应宽度 */}
          <button
            type="button"
            onClick={handleFitWidth}
            title={t('自适应宽度')}
            className="flex items-center gap-1 px-1.5 py-0.5 text-[11px] text-ink-soft hover:bg-card/70 rounded-none transition"
          >
            <Maximize2 size={12} />
            <span>{t('自适应')}</span>
          </button>

          <span aria-hidden="true" className="mx-1 h-3.5 w-px bg-line" />

          {/* 文档内查找：正文都在画布里，浏览器自带的 Ctrl+F 什么也搜不到 */}
          <button
            type="button"
            onClick={find.openBar}
            title={t('在本文档中查找 (Ctrl+F)')}
            className="flex h-7 w-7 items-center justify-center rounded-none text-ink-soft hover:bg-card/70 hover:text-ink transition"
          >
            <Search size={14} />
          </button>
        </div>
      </div>

      {find.open ? (
        <PdfFindBar
          query={find.query}
          onQuery={find.setQuery}
          onNext={find.next}
          onPrev={find.prev}
          onClose={find.closeBar}
          total={find.total}
          index={find.index}
          scanned={find.scanned}
          numPages={numPages}
          running={find.running}
        />
      ) : null}

      <PdfOcrBanner
        enabled={ocrEnabled}
        dismissed={!ocrNeeded || ocrBannerDismissed}
        onDismiss={() => setOcrBannerDismissed(true)}
      />

      {/* 视图展现：高性能虚拟滚动（翻页模式已退役，2026-11-15） */}
      <div
        ref={scrollRef}
        onScroll={handleScroll}
        onContextMenu={(e) => {
          e.preventDefault()
          const pageEl = (e.target as HTMLElement).closest('[data-page-number]')
          setContextMenu({
            x: e.clientX,
            y: e.clientY,
            pageNum: pageEl ? Number(pageEl.getAttribute('data-page-number')) : currentPage,
          })
        }}
        className="flex min-h-0 flex-1 flex-col items-center overflow-y-auto overflow-x-auto bg-paper/50 p-4"
      >
        {scrollPages}
      </div>

      {explainLayer}

      <PdfContextMenu
        menu={contextMenu}
        onClose={() => setContextMenu(null)}
        onClearOcrCache={handleClearOcrCache}
        onInspectOcr={(pageNum) => setInspectPage(pageNum)}
        showOcrText={showOcrText}
        onToggleOcrText={() => setShowOcrText((v) => !v)}
      />

      {inspectPage !== null && pdfDoc && (
        <OcrDebugOverlay
          pdfDoc={pdfDoc}
          pageNum={inspectPage}
          docPath={path}
          scrollRef={scrollRef}
          onClose={() => setInspectPage(null)}
        />
      )}

      {/* 缩放浮动提示徽章（滚轮或按钮缩放时短暂显示） */}
      {zoomHud && (
        <div className="pointer-events-none absolute bottom-6 right-6 z-30 rounded-none bg-paper-deep/90 px-3 py-1.5 text-[12px] font-mono font-medium text-ink shadow-md border border-line backdrop-blur transition-opacity">
          {Math.round(zoom * 100)}%
        </div>
      )}
    </div>
  )
})

export default PdfDocView
