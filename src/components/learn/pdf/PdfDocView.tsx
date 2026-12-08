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
import { PdfPageMetrics, type PdfPageSize } from '../../../learn/pdfOffsets'
import { fileNameOf } from '../../../learn/tabs'
import { t } from '../../../i18n'
import { PdfPageItem, PdfPagePlaceholder } from './PdfPageItem'
import { PdfFindBar } from './PdfFindBar'
import { PdfOcrRail } from './PdfOcrRail'
import { disposeOcrProgress, initOcrProgress } from '../../../lib/ocr/ocrProgress'
import { usePdfFind } from './usePdfFind'
import { usePdfDocument } from './usePdfDocument'
import { PdfSelectionMenu, type PdfSelection } from './PdfSelectionMenu'
import {
  annotationsToNode,
  newPdfAnnotationId,
  type PdfAnnotation,
} from './pdfAnnotations'
import { generateUnderstandExplanation } from '../../../learn/ai/understand'
import type { Annotation } from '../../../learn/types'
import type { FileOcrCache } from '../../../learn/v4/model'
import { usePdfFileNode } from './usePdfFileNode'
import {
  currentAnnotationJump,
  finishAnnotationJump,
  subscribeAnnotationJump,
  type AnnotationJump,
} from '../annotationJump'
import ConfirmDialog from '../../ConfirmDialog'
import NoteDialog from '../NoteDialog'
import { usePdfUnderstandChat } from './usePdfUnderstandChat'

interface Props {
  path: string
  scale?: number
  /** 说一句话（复制成功、询问不可用这类） */
  onToast?: (msg: string) => void
  /**
   * 右键「创建节点」：把这份 PDF 复制进目标 files/ 并建卡。返回新节点，供「未绑定先建节点」
   * 的标记闸门在同一次动作里继续写入。
   */
  onCreateNode?: (
    path: string,
    title: string,
    seed?: { annotations: Annotation[]; ocrCache?: FileOcrCache },
  ) => Promise<{ nodeId: string } | null> | void
  /** 划词「询问」：交给当前目标导师 */
  onAsk?: (payload: { question: string; text: string; pageNum: number; path: string; title: string }) => void
  /** 这枚页签背后的文件节点（缺省 = 还没绑定节点，标注暂存 localStorage） */
  fileNodeId?: string
  /** 文件节点上的标注 / OCR 缓存：绑定后以节点为准 */
  nodeAnnotations?: Annotation[]
  nodeOcrCache?: FileOcrCache
  /** 写回文件节点（标注、OCR 缓存都从这里落库） */
  onUpdateNode?: (patch: { annotations?: Annotation[]; ocrCache?: FileOcrCache }) => void
}

/** 连续滚动模式的活跃窗口半宽：当前页 ±2 挂真页，其余全是轻占位 */
const VIRTUAL_OVERSCAN = 2

export const PdfDocView = memo(function PdfDocView({
  path,
  scale: baseScale = 1.0,
  onToast,
  onCreateNode,
  onAsk,
  fileNodeId,
  nodeAnnotations,
  nodeOcrCache,
  onUpdateNode,
}: Props) {
  const [currentPage, setCurrentPage] = useState(1)
  const [zoom, setZoom] = useState(1.15 * baseScale)
  const [isEditingPage, setIsEditingPage] = useState(false)
  const [pageInput, setPageInput] = useState('')
  /** 尺寸登记版本号：新页面量测上报时 +1，让占位与换算表拿到精确高度 */
  const [dimsVersion, setDimsVersion] = useState(0)

  const rootRef = useRef<HTMLDivElement | null>(null)
  const scrollRef = useRef<HTMLDivElement | null>(null)

  /** 划词浮动菜单的当前选区（选区丢失后仍留一份，顶栏「询问」还要用它） */
  const [selection, setSelection] = useState<PdfSelection | null>(null)
  const [selectionOpen, setSelectionOpen] = useState(false)
  /** 「未绑定先建节点」的标记闸门：确认框与进行中的创建 */
  const [pendingMark, setPendingMark] = useState<PdfSelection | null>(null)
  const [creatingNode, setCreatingNode] = useState(false)
  /** 注解统计 tip 里点「修改」：用与正文注解同一个 NoteDialog */
  const [editingId, setEditingId] = useState<string | null>(null)

  const askSelected = useCallback(() => {
    if (!selection) {
      onToast?.(t('先在 PDF 中选中一段文字'))
      return
    }
    setSelection({ ...selection, openMode: 'ask' })
    setSelectionOpen(true)
  }, [selection, onToast])

  /** 页高换算表（ref 持有，方法本身不触发渲染；变化经 dimsVersion 广播） */
  const pageMetrics = useRef(new PdfPageMetrics())
  const { pdfDoc, numPages, loading, error } = usePdfDocument(path, pageMetrics)
  const name = fileNameOf(path)
  const find = usePdfFind({ pdfDoc, numPages })
  const {
    annotations,
    setAnnotations,
    nodeAnnotView,
    ocrCache,
    writeOcrPage,
    clearNodeOcrCache,
    createNode,
    updateAnnotationBody: updateBody,
    deleteAnnotation: deleteBody,
  } = usePdfFileNode({
    path,
    fileNodeId,
    nodeAnnotations,
    nodeOcrCache,
    onUpdateNode,
    onCreateNode,
    onToast,
    title: name,
  })

  const { openUnderstandChat, resetUnderstandChat, understandLayer } = usePdfUnderstandChat({
    name,
    annotations,
    setAnnotations,
  })
  const { toolbar: explainToolbar, layer: explainLayer, explanationsFor, onExplainHover } =
    usePdfExplain({
      scrollRef,
      onAsk: askSelected,
      onEditAnnotation: (id) => setEditingId(id),
      onFollowUp: openUnderstandChat,
    })

  // 换文件：收起选区与注解输入框（标注状态由 usePdfFileNode 自己重置）
  useEffect(() => {
    setSelection(null)
    setSelectionOpen(false)
    setEditingId(null)
    resetUnderstandChat()
  }, [path, fileNodeId, resetUnderstandChat])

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

  /**
   * 拓扑图文件卡的注解统计点过来：先让目标页进入活跃窗口（±2 才挂真页），
   * 下一帧再滚过去；action==='edit' 顺手把注解输入框开在那一页上。
   */
  const pendingJumpRef = useRef<AnnotationJump | null>(null)
  const applyAnnotationJump = useCallback(
    (jump: AnnotationJump) => {
      pendingJumpRef.current = null
      const p = Math.max(1, Math.min(numPages || 1, jump.annotation.pageNum ?? 1))
      setCurrentPage(p)
      requestAnimationFrame(() => requestAnimationFrame(() => scrollToPage(p)))
      if (jump.action === 'edit' && jump.annotation.id) setEditingId(jump.annotation.id)
      finishAnnotationJump(jump)
    },
    [numPages, scrollToPage],
  )
  useEffect(
    () =>
      subscribeAnnotationJump((jump) => {
        if (jump.target !== 'file' || !fileNodeId || jump.nodeId !== fileNodeId) return
        pendingJumpRef.current = jump
        if (pdfDoc && numPages > 0) applyAnnotationJump(jump)
      }),
    [fileNodeId, pdfDoc, numPages, applyAnnotationJump],
  )
  useEffect(() => {
    const jump = pendingJumpRef.current ?? currentAnnotationJump()
    if (!jump || jump.target !== 'file' || !fileNodeId || jump.nodeId !== fileNodeId) return
    if (pdfDoc && numPages > 0) applyAnnotationJump(jump)
  }, [pdfDoc, numPages, fileNodeId, applyAnnotationJump])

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
    // 文件节点上的那份缓存一起清：否则换页回来又会命中节点缓存，右键「清缓存」等于没清
    clearNodeOcrCache()
  }, [path, clearNodeOcrCache])

  /**
   * 读当前 DOM 选区：只认 PDF 页面里的文字层（矢量 TextLayer 或 OCR 挂贴）。
   * 返回的矩形一律转成页面百分比——缩放后标注还贴在同一行字上。
   */
  const readSelection = useCallback((): PdfSelection | null => {
    const root = scrollRef.current
    const sel = window.getSelection()
    if (!root || !sel || sel.rangeCount === 0 || sel.isCollapsed) return null
    const text = sel.toString().replace(/[ \t]+/g, ' ').trim()
    if (!text) return null
    const range = sel.getRangeAt(0)
    const anchorNode = range.commonAncestorContainer
    const anchorEl =
      anchorNode.nodeType === Node.ELEMENT_NODE
        ? (anchorNode as HTMLElement)
        : anchorNode.parentElement
    const pageEl = anchorEl?.closest<HTMLElement>('[data-page-number]')
    if (!pageEl || !root.contains(pageEl)) return null
    const pageNum = Number(pageEl.dataset.pageNumber)
    if (!Number.isFinite(pageNum) || pageNum < 1) return null
    const pr = pageEl.getBoundingClientRect()
    if (pr.width <= 0 || pr.height <= 0) return null

    const rawRects = Array.from(range.getClientRects()).filter(
      (r) => r.width > 0 && r.height > 0 && r.right > pr.left && r.left < pr.right && r.bottom > pr.top && r.top < pr.bottom,
    )
    if (rawRects.length === 0) return null
    const rects = rawRects.slice(0, 80).map((r) => {
      const left = Math.max(r.left, pr.left)
      const top = Math.max(r.top, pr.top)
      const right = Math.min(r.right, pr.right)
      const bottom = Math.min(r.bottom, pr.bottom)
      return {
        left: Number((((left - pr.left) / pr.width) * 100).toFixed(4)),
        top: Number((((top - pr.top) / pr.height) * 100).toFixed(4)),
        width: Number((((right - left) / pr.width) * 100).toFixed(4)),
        height: Number((((bottom - top) / pr.height) * 100).toFixed(4)),
      }
    })
    const first = rawRects[0]
    return {
      text: text.slice(0, 4000),
      pageNum,
      rects,
      x: Math.max(8, first.left + 4),
      y: Math.min(window.innerHeight - 12, first.bottom + 6),
    }
  }, [])

  const copyText = useCallback(
    async (text: string) => {
      try {
        await navigator.clipboard.writeText(text)
        onToast?.(t('已复制'))
      } catch {
        // 剪贴板权限被挡时退一次 execCommand：菜单点完选区已经没了，只能写进临时 textarea
        try {
          const ta = document.createElement('textarea')
          ta.value = text
          ta.style.position = 'fixed'
          ta.style.opacity = '0'
          document.body.appendChild(ta)
          ta.select()
          document.execCommand('copy')
          ta.remove()
          onToast?.(t('已复制'))
        } catch {
          onToast?.(t('复制失败'))
        }
      }
    },
    [onToast],
  )

  const understandSelection = useCallback(
    async (sel: PdfSelection) => {
      const body = await generateUnderstandExplanation({
        request: {
          term: sel.text,
          tab: {
            kind: 'pdf',
            title: name,
            detail: `第 ${sel.pageNum} 页`,
          },
        },
        onWrite: () => {
          // 生成期间这条 PdfAnnotation 还不存在；下面 setAnnotations 一次写入
        },
      })
      setAnnotations((prev) => {
        // 同一页同一段再「了解」一次：更新那一条，不在原文上叠第二层热区
        const rest = prev.filter(
          (a) => !(a.kind === 'understand' && a.pageNum === sel.pageNum && a.text === sel.text),
        )
        return [
          ...rest,
          {
            id: newPdfAnnotationId(),
            pageNum: sel.pageNum,
            kind: 'understand',
            text: sel.text,
            note: body,
            // 重新了解同一个词条＝重新开始一段对话，旧追问不再适用
            thread: [],
            rects: sel.rects,
            createdAt: Date.now(),
          },
        ]
      })
      return body
    },
    [name, setAnnotations],
  )

  const saveSelectionNote = useCallback(
    (sel: PdfSelection, body: string) => {
      if (!body) return
      setAnnotations((prev) => {
        const rest = prev.filter(
          (a) => !(a.kind === 'note' && a.pageNum === sel.pageNum && a.text === sel.text),
        )
        return [
          ...rest,
          {
            id: newPdfAnnotationId(),
            pageNum: sel.pageNum,
            kind: 'note',
            text: sel.text,
            note: body,
            rects: sel.rects,
            createdAt: Date.now(),
          },
        ]
      })
      onToast?.(t('已为选段添加注解'))
    },
    [onToast],
  )

  const toggleSelectionMark = useCallback(
    (sel: PdfSelection) => {
      const existing = annotations.find(
        (a) => a.kind === 'mark' && a.pageNum === sel.pageNum && a.text === sel.text,
      )
      // 未绑定节点：标记没有地方存。先问「是否为当前文件创建节点」，取消就不写
      if (!fileNodeId) {
        if (existing) {
          setAnnotations((prev) => prev.filter((a) => a.id !== existing.id))
          onToast?.(t('已取消标记'))
        } else {
          setPendingMark(sel)
        }
        return
      }
      if (existing) {
        setAnnotations((prev) => prev.filter((a) => a.id !== existing.id))
        onToast?.(t('已取消标记'))
        return
      }
      setAnnotations((prev) => [
        ...prev,
        {
          id: newPdfAnnotationId(),
          pageNum: sel.pageNum,
          kind: 'mark',
          text: sel.text,
          note: '',
          rects: sel.rects,
          createdAt: Date.now(),
        },
      ])
      onToast?.(t('已标记'))
    },
    [annotations, fileNodeId, onToast],
  )

  /** 确认框点「创建节点并标记」：节点建好、页签换到节点页签，标记随 seed 一起落库 */
  const confirmMarkWithNode = useCallback(async () => {
    if (!pendingMark || creatingNode) return
    setCreatingNode(true)
    const mark: PdfAnnotation = {
      id: newPdfAnnotationId(),
      pageNum: pendingMark.pageNum,
      kind: 'mark',
      text: pendingMark.text,
      note: '',
      rects: pendingMark.rects,
      createdAt: Date.now(),
    }
    const next = [...annotations, mark]
    const ready = await createNode({
      annotations: annotationsToNode(next),
      ...(Object.keys(ocrCache.pages).length ? { ocrCache } : {}),
    })
    setCreatingNode(false)
    setPendingMark(null)
    if (!ready) onToast?.(t('没有创建节点，标记没有保存'))
  }, [pendingMark, creatingNode, annotations, ocrCache, createNode, onToast])

  const updateAnnotationBody = useCallback(
    (id: string, body: string) => {
      updateBody(id, body)
      setEditingId(null)
    },
    [updateBody],
  )

  const deleteAnnotation = useCallback(
    (id: string) => {
      if (!id) return
      deleteBody(id)
      setEditingId(null)
    },
    [deleteBody],
  )

  /** 统计条目 → 页码定位：先让那一页进入 ±2 活跃窗口，下一帧滚过去 */
  const locateAnnotation = useCallback(
    (a: Annotation) => {
      scrollToPage(a.pageNum ?? 1)
    },
    [scrollToPage],
  )

  const editing = editingId ? annotations.find((a) => a.id === editingId) : null

  const askSelection = useCallback(
    (sel: PdfSelection, question: string) => {
      if (!onAsk) {
        onToast?.(t('当前页面还不能提问'))
        return
      }
      onAsk({ question, text: sel.text, pageNum: sel.pageNum, path, title: name })
    },
    [onAsk, onToast, path, name],
  )

  const marksFor = useCallback(
    (pageNum: number) => annotations.filter((a) => a.pageNum === pageNum),
    [annotations],
  )
  const selectionMarked = !!selection && annotations.some(
    (a) => a.kind === 'mark' && a.pageNum === selection.pageNum && a.text === selection.text,
  )
  useEffect(() => {
    // OCR 接入状态随「设置 → 模型 → 能力接入」变化：订阅 AI 设置（能力的落点在 ai 片）
    return subscribeCapabilities(() => setOcrEnabled(capsOcrOn()))
  }, [])

  // 侧栏的页面状态表：文档页数确定后初始化；页数不变时重复调用不重置
  useEffect(() => {
    if (numPages > 0) initOcrProgress(path, numPages)
  }, [path, numPages])
  useEffect(() => () => disposeOcrProgress(path), [path])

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
                  marks={marksFor(pageNum)}
                  find={quadsOf(pageNum)}
                  cachedOcr={ocrCache.pages[String(pageNum)]}
                  onOcrPage={writeOcrPage}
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
    [numPages, winStart, winEnd, zoom, path, pdfDoc, dimsVersion, handleDimensions, handleRequireOcr, ocrEpoch, showOcrText, explanationsFor, onExplainHover, marksFor, quadsOf, ocrCache, writeOcrPage],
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

      <div className="relative flex min-h-0 flex-1">
        <PdfOcrRail
          docPath={path}
          numPages={numPages}
          currentPage={currentPage}
          onSelectPage={scrollToPage}
          onInspectOcr={(pageNum) => setInspectPage(pageNum)}
          annotations={nodeAnnotView}
          onLocateAnnotation={locateAnnotation}
          onEditAnnotation={(a) => a.id && setEditingId(a.id)}
          onDeleteAnnotation={(a) => deleteAnnotation(a.id ?? '')}
        />

        <div className="flex min-h-0 min-w-0 flex-1 flex-col pl-10">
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
            onMouseUp={(e) => {
              if (e.button !== 0) return
              // 等浏览器把选区落定（拖选最后一帧有时在 mouseup 之后才更新）
              window.setTimeout(() => {
                const sel = readSelection()
                if (sel) {
                  setSelection(sel)
                  setSelectionOpen(true)
                } else {
                  setSelection(null)
                  setSelectionOpen(false)
                }
              }, 0)
            }}
            onContextMenu={(e) => {
              e.preventDefault()
              const pageEl = (e.target as HTMLElement).closest('[data-page-number]')
              const pageNum = pageEl ? Number(pageEl.getAttribute('data-page-number')) : currentPage
              const sel = readSelection()
              // 右键有时会先把选区收掉：同一页上一刻的划词仍算数，否则「复制」永远不出现
              const remembered = selection?.pageNum === pageNum ? selection.text : ''
              setSelectionOpen(false)
              setContextMenu({
                x: e.clientX,
                y: e.clientY,
                pageNum,
                selectionText: sel?.text || remembered,
              })
            }}
            className="flex min-h-0 flex-1 flex-col items-center overflow-y-auto overflow-x-auto bg-paper/50 p-4"
          >
            {scrollPages}
          </div>
        </div>
      </div>

      {explainLayer}

      <PdfSelectionMenu
        open={selectionOpen}
        selection={selection}
        marked={selectionMarked}
        onClose={() => setSelectionOpen(false)}
        onUnderstand={understandSelection}
        onSaveNote={saveSelectionNote}
        onAsk={askSelection}
        onToggleMark={toggleSelectionMark}
      />

      <PdfContextMenu
        menu={contextMenu}
        onClose={() => setContextMenu(null)}
        onClearOcrCache={handleClearOcrCache}
        onInspectOcr={(pageNum) => setInspectPage(pageNum)}
        showOcrText={showOcrText}
        onToggleOcrText={() => setShowOcrText((v) => !v)}
        onCreateNode={() => {
          void createNode({
            annotations: annotationsToNode(annotations),
            ...(Object.keys(ocrCache.pages).length ? { ocrCache } : {}),
          })
        }}
        onCopySelection={(text) => void copyText(text)}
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

      {/* 未绑定节点时点「标记」：先问是否给当前文件建节点；取消就不写 */}
      {pendingMark && (
        <ConfirmDialog
          title={t('这个文件还没有节点')}
          message={t(
            '标记和注解要存在文件节点上。是否为当前文件创建节点？\n创建后会把文件复制进目标的 files 目录，并自动打开节点页签。',
          )}
          confirmLabel={creatingNode ? t('正在创建…') : t('创建节点并标记')}
          onConfirm={() => {
            if (!creatingNode) void confirmMarkWithNode()
          }}
          onCancel={() => {
            if (creatingNode) return
            setPendingMark(null)
            onToast?.(t('没有创建节点，标记没有保存'))
          }}
        />
      )}

      {/* 统计 tip 里点「修改」：复用正文注解同一个输入框 */}
      {editing && (
        <NoteDialog
          term={editing.text}
          initial={editing.note}
          editing
          onSubmit={(body) => updateAnnotationBody(editing.id, body)}
          onDelete={() => deleteAnnotation(editing.id)}
          onCancel={() => setEditingId(null)}
        />
      )}

      {/* 缩放浮动提示徽章（滚轮或按钮缩放时短暂显示） */}
      {zoomHud && (
        <div className="pointer-events-none absolute bottom-6 right-6 z-30 rounded-none bg-paper-deep/90 px-3 py-1.5 text-[12px] font-mono font-medium text-ink shadow-md border border-line backdrop-blur transition-opacity">
          {Math.round(zoom * 100)}%
        </div>
      )}

      {understandLayer}
    </div>
  )
})

export default PdfDocView
