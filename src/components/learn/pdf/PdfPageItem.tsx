/**
 * PDF 单页与占位（从 PdfDocView 抽出，2026-12-04）：主组件要装查找条与文字层切换，
 * 体积已经贴着红线，把「一页怎么画」独立出来。
 *
 * 一页里叠了几层，从下到上是：画布 → 查找高亮 → 框选解释热区 → 文字层
 * （矢量页用 pdf.js 官方 TextLayer，扫描件用 lib/ocr 的 OCR 挂贴）→ 调试矩形。
 * 占位页只有一条编号，页高由 PdfPageMetrics 的换算表给。
 */
import { memo, useCallback, useEffect, useRef, useState } from 'react'
import { OcrTextOverlay, extractOrOcrPageText, type OcrLineItem } from '../../../lib/ocr/pdfTextLayer'
import { setPageOcrState } from '../../../lib/ocr/ocrProgress'
import { capsOcrOn } from '../../../lib/capabilities'
import type { PdfQuad } from '../../../learn/pdfFind'
import type { PdfPageSize } from '../../../learn/pdfOffsets'
import type { PDFDocumentProxy } from 'pdfjs-dist'
import { PdfTextLayer } from './PdfTextLayer'
import type { PdfExplanation, PdfTipAnchor } from './PdfExplain'
import type { PdfAnnotation } from './pdfAnnotations'
import type { FileOcrPage } from '../../../learn/v4/model'
import { countFollowUps } from '../../../../shared/understandFollowUp'

/** 触发 OCR 的观察器余量（px）：页面真视口 300px 内才做识别，纯预取只渲染不识别 */
const OCR_NEAR_PX = 300
/** 渲染预取余量（px）：提前约一屏把画布画好 */
const RENDER_AHEAD_PX = 1000

interface PlaceholderProps {
  pageNum: number
  width: number
  height: number
}

/**
 * 虚拟占位：离视口较远的页只挂极简节点，释放画布上下文与显存。
 * 纯展示（无观察器）：换页由外层按换算表现算，不再自己盯着视口。
 */
export const PdfPagePlaceholder = memo(function PdfPagePlaceholder({
  pageNum,
  width,
  height,
}: PlaceholderProps) {
  return (
    <div
      data-page-number={pageNum}
      className="relative my-4 flex shrink-0 items-center justify-center overflow-hidden border border-line/30 bg-paper/60 select-none rounded-none"
      style={{
        width: `${width}px`,
        height: `${height}px`,
        minHeight: `${height}px`,
        maxWidth: '100%',
      }}
    >
      <span className="text-[12px] font-mono text-ink-faint/50">- {pageNum} -</span>
    </div>
  )
})

export interface PdfPageItemProps {
  pdfDoc: PDFDocumentProxy
  pageNum: number
  zoom: number
  docPath: string
  eagerRender?: boolean
  /** 扫描页且 OCR 插件未开：提示外层把「装 OCR 插件」的 Banner 再请出来 */
  onRequireOcr?: () => void
  /** 上报本页 scale=1 基准尺寸（换算表与占位共用的口径，跨 zoom 复用） */
  onDimensions?: (pageNum: number, base: PdfPageSize) => void
  /** 重挂时的已知基准尺寸（换算表里登记过的）：免得先按 800px 兜底再跳一次高度 */
  initialBase?: PdfPageSize
  /** 本文档的 OCR 缓存纪元：右键清缓存会 bump 它，本页据此撤下旧挂贴、清记账并当场重提取 */
  ocrEpoch: number
  /** 挂贴文字显隐（对齐调试态） */
  showOcrText: boolean
  /** 本页上已有的框选解释（百分比坐标，zoom 无关） */
  explanations?: PdfExplanation[]
  /** 悬停到解释热区：把解释文本、鼠标位置、类型与标记矩形交给外层浮窗 */
  onExplainHover?: (
    text: string | null,
    x: number,
    y: number,
    kind?: 'note' | 'understand',
    annotationId?: string,
    anchor?: PdfTipAnchor,
    followUps?: number,
  ) => void
  /** 划词留下的标注：了解 / 注解 / 标记（百分比矩形，zoom 无关） */
  marks?: PdfAnnotation[]
  /** 本文档查找在本页的命中矩形；activeIndex 是「当前那一处」，-1 表示本页只有普通命中 */
  find?: { quads: PdfQuad[]; activeIndex: number } | null
  /** 文件节点上这一页已有的文字层缓存（含 OCR 行）：命中就不必再识别一次 */
  cachedOcr?: FileOcrPage
  /** 本页识别完成：交给 PdfDocView 写回文件节点（换机器 / 删原文件都还在） */
  onOcrPage?: (pageNum: number, page: FileOcrPage) => void
}

/**
 * 单页渲染：两级 IntersectionObserver 分级预取（渲染便宜先做、OCR 昂贵近了才做），
 * 节约显存与计算的同时把昂贵路径挡在真视口之外。
 */
export const PdfPageItem = memo(function PdfPageItem({
  pdfDoc,
  pageNum,
  zoom,
  docPath,
  eagerRender,
  onRequireOcr,
  onDimensions,
  initialBase,
  ocrEpoch,
  showOcrText,
  explanations,
  onExplainHover,
  marks,
  find,
  cachedOcr,
  onOcrPage,
}: PdfPageItemProps) {
  const containerRef = useRef<HTMLDivElement | null>(null)
  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const [dimensions, setDimensions] = useState<PdfPageSize | null>(initialBase ?? null)
  const renderedRef = useRef(false)
  const loadingRef = useRef(false)
  const nextRenderRequestedRef = useRef(false)
  const renderTaskRef = useRef<{ cancel: () => void } | null>(null)
  const [textLines, setTextLines] = useState<OcrLineItem[]>(() => cachedOcr?.lines ?? [])
  /** 这一页是扫描件（没有矢量文本）：文字层退回 OCR 挂贴 */
  const [scanned, setScanned] = useState(() => Boolean(cachedOcr?.isScanned && cachedOcr.lines.length))
  /** 节点缓存已经在手：不需要再问 caps 缓存 / OCR */
  const nodeCacheRef = useRef(Boolean(cachedOcr?.lines.length))
  /** 一旦确认有原生文字就锁死：即使 OCR 观察器在状态更新前抢跑，也不再走 OCR */
  const nativeTextRef = useRef(Boolean(cachedOcr?.lines.length && !cachedOcr?.isScanned))
  const extractingRef = useRef(false)
  /** 提取记账：同一页同一档位（矢量/OCR × 插件开关）只试一次，别让重入观察区反复空跑 */
  const attemptedRef = useRef<Set<string>>(new Set())

  const publish = useCallback(
    (phase: Parameters<typeof setPageOcrState>[2], note?: string) => {
      setPageOcrState(docPath, pageNum, phase, note)
    },
    [docPath, pageNum],
  )

  /** 清缓存纪元的最新值：在途识别回来时若纪元已变，结果直接作废 */
  const epochRef = useRef(ocrEpoch)
  epochRef.current = ocrEpoch

  const loadText = useCallback(
    async (allowOcr: boolean) => {
      if (extractingRef.current || !pdfDoc) return
      // 文件节点上已经有这一页的文字层：直接用它，不再走 caps 缓存 / OCR
      if (nodeCacheRef.current) return
      // 已有原生文字：OCR 观察器晚到也不允许再识别，文字层统一走 pdf.js TextLayer
      if (allowOcr && nativeTextRef.current) return
      // 记账键带上 OCR 接入状态与缓存纪元：接入方式、开关或「清缓存」都是新档位
      const attemptKey = `${allowOcr ? 'ocr' : 'vec'}:${capsOcrOn() ? 1 : 0}:${ocrEpoch}`
      if (attemptedRef.current.has(attemptKey)) return
      attemptedRef.current.add(attemptKey)
      extractingRef.current = true
      const epochAtStart = ocrEpoch
      // 进入 OCR 放行区就先记排队：真正开始请求由 onOcrStart 改成「识别中」
      if (allowOcr) publish('queued')
      try {
        const res = await extractOrOcrPageText(
          pdfDoc,
          pageNum,
          docPath,
          canvasRef.current,
          allowOcr,
          allowOcr ? () => publish('running') : undefined,
        )
        // 识别期间右键清过缓存：这一份属于旧纪元，不能把旧页写回节点
        if (epochAtStart !== epochRef.current) return
        if (res.lines.length > 0) {
          if (!res.isScanned) nativeTextRef.current = true
          setTextLines(res.lines)
          setScanned(res.isScanned)
          publish(res.isScanned ? 'done' : 'vector')
        } else if (allowOcr) {
          if (res.rawOcrText) publish('textOnly')
          else if (res.isScanned) publish(capsOcrOn() ? 'empty' : 'off')
        }
        // 文字层落到文件节点：OCR 贵、下次打开（甚至换机器）不该再识别一次
        if (res.lines.length > 0 || res.rawOcrText) {
          onOcrPage?.(pageNum, {
            lines: res.lines,
            isScanned: res.isScanned,
            ...(res.rawOcrText ? { rawOcrText: res.rawOcrText } : {}),
            createdAt: Date.now(),
          })
        }
        if (res.isScanned && !capsOcrOn()) {
          onRequireOcr?.()
        }
      } catch (err) {
        if (epochAtStart === epochRef.current) {
          publish('error', err instanceof Error ? err.message : undefined)
        }
      } finally {
        extractingRef.current = false
      }
    },
    [pdfDoc, pageNum, docPath, onRequireOcr, ocrEpoch, publish, onOcrPage],
  )

  /** 清缓存 effect 只认纪元变化，不能把 `loadText` 的变化当成清缓存 */
  const loadTextRef = useRef(loadText)
  loadTextRef.current = loadText

  // 节点缓存直接命中：把这一页的 OCR 进度也标成已就绪（否则左栏仍显示「未处理」）
  useEffect(() => {
    if (cachedOcr?.lines.length) publish(cachedOcr.isScanned ? 'done' : 'vector')
    // 只在挂载时认一次节点缓存；之后的刷新由 loadText / 清缓存纪元负责
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // 节点缓存**晚到**（存储还没 hydrate、或另一处刚写入）：本页已经挂载也要接住，
  // 否则看起来就是「节点上明明有缓存，页面却空着」。
  useEffect(() => {
    if (!cachedOcr?.lines.length) return
    if (textLines.length > 0) return
    nodeCacheRef.current = true
    nativeTextRef.current = !cachedOcr.isScanned
    setTextLines(cachedOcr.lines)
    setScanned(cachedOcr.isScanned)
    publish(cachedOcr.isScanned ? 'done' : 'vector')
  }, [cachedOcr, textLines.length, publish])

  // 右键「清除本文档 OCR 缓存」（纪元 bump）之后：记账清空、旧挂贴撤下、当场重提取——
  // ocrKey 已经换键（缓存 miss），重提取会真按当前引擎重新识别一次。
  // 注意只认纪元变化：挂载时纪元本来就等于当前值，不能执行清空。
  useEffect(() => {
    if (epochRef.current === ocrEpoch) return
    epochRef.current = ocrEpoch
    nativeTextRef.current = false
    // 清除缓存也把「节点上那一页」作废：否则下一次 loadText 又会拿它当已有结果
    nodeCacheRef.current = false
    attemptedRef.current.clear()
    setTextLines([])
    publish('idle')
    if (renderedRef.current) void loadTextRef.current(true)
  }, [ocrEpoch, publish])

  // 1. 量测 scale=1 基准尺寸：上报换算表与占位（跨 zoom 复用），本地按 zoom 折算显示尺寸
  useEffect(() => {
    let alive = true
    void (async () => {
      try {
        const page = await pdfDoc.getPage(pageNum)
        if (!alive) return
        const vp = page.getViewport({ scale: 1 })
        const base = { width: Math.floor(vp.width), height: Math.floor(vp.height) }
        setDimensions(base)
        onDimensions?.(pageNum, base)
      } catch {}
    })()
    return () => {
      alive = false
    }
  }, [pdfDoc, pageNum, onDimensions])

  // 2. 页面渲染：正在渲染时取消并排队最新一轮；已渲染完成则绝不重复
  const renderPage = useCallback(async () => {
    if (!canvasRef.current || renderedRef.current) return

    if (loadingRef.current) {
      if (renderTaskRef.current) {
        try {
          renderTaskRef.current.cancel()
        } catch {}
        renderTaskRef.current = null
      }
      nextRenderRequestedRef.current = true
      return
    }

    loadingRef.current = true

    try {
      const page = await pdfDoc.getPage(pageNum)
      const canvas = canvasRef.current
      if (!canvas) return

      const pixelRatio = Math.max(1, Math.min(2.5, window.devicePixelRatio || 1))
      // 直接以包含设备像素比的 scale 获取 viewport，保证高分屏下超清栅格化
      const viewport = page.getViewport({ scale: zoom * pixelRatio })

      canvas.width = Math.floor(viewport.width)
      canvas.height = Math.floor(viewport.height)
      canvas.style.width = `${Math.floor(viewport.width / pixelRatio)}px`
      canvas.style.height = `${Math.floor(viewport.height / pixelRatio)}px`

      const ctx = canvas.getContext('2d')
      if (!ctx) return

      ctx.fillStyle = '#ffffff'
      ctx.fillRect(0, 0, canvas.width, canvas.height)

      const task = page.render({
        canvasContext: ctx,
        viewport,
      } as unknown as Parameters<typeof page.render>[0])
      renderTaskRef.current = task

      await task.promise
      renderedRef.current = true
      void loadText(false)
    } catch (err: unknown) {
      if (err && typeof err === 'object' && 'name' in err && (err as { name: string }).name === 'RenderingCancelledException') {
        // 正常取消，忽略
      } else {
        console.warn(`[pdf] 渲染第 ${pageNum} 页失败:`, err)
      }
    } finally {
      loadingRef.current = false
      renderTaskRef.current = null
      if (nextRenderRequestedRef.current) {
        nextRenderRequestedRef.current = false
        void renderPage()
      }
    }
  }, [pdfDoc, pageNum, zoom, loadText])

  // 缩放：旧画布**先按新尺寸拉伸**（立刻有画面、不闪白），60ms 后再重绘高清。
  // 只做「复位 → 重绘」的话，中间那段画布还是旧尺寸，页面会像缩水一样跳一下。
  useEffect(() => {
    renderedRef.current = false
    const canvas = canvasRef.current
    if (canvas && dimensions) {
      canvas.style.width = `${Math.floor(dimensions.width * zoom)}px`
      canvas.style.height = `${Math.floor(dimensions.height * zoom)}px`
    }
    const timer = setTimeout(() => {
      void renderPage()
    }, 60)
    return () => clearTimeout(timer)
  }, [zoom, renderPage, dimensions])

  // 首页及前 3 页或翻页模式明确要求预热（eagerRender）时主动触发渲染，彻底避免切页闪屏
  useEffect(() => {
    if (eagerRender || pageNum <= 3) {
      void renderPage()
    }
  }, [eagerRender, pageNum, renderPage])

  // 监听全局插件状态切换事件（例如用户在设置中开启了 OCR 插件）
  useEffect(() => {
    const handlePluginChange = () => {
      if (textLines.length === 0 && renderedRef.current) {
        void loadText(true)
      }
    }
    window.addEventListener('moji:plugin-toggle', handlePluginChange)
    return () => window.removeEventListener('moji:plugin-toggle', handlePluginChange)
  }, [textLines.length, loadText])

  // 3. 渲染预取观察器（1000px）：滚动进入前把画布画好；矢量文本便宜，随渲染一起预取
  useEffect(() => {
    const el = containerRef.current
    if (!el) return

    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) {
            if (!renderedRef.current) {
              void renderPage()
            } else if (textLines.length === 0) {
              void loadText(false)
            }
          }
        }
      },
      { rootMargin: `${RENDER_AHEAD_PX}px 0px ${RENDER_AHEAD_PX}px 0px` },
    )

    observer.observe(el)
    return () => observer.disconnect()
  }, [renderPage, textLines.length, loadText])

  // 4. OCR 放行观察器（300px）：页面真视口 300px 内才做识别——昂贵路径只对
  //    真正要看的页放行，快速滚动时预取窗口里的扫描页不会排队跑 OCR
  useEffect(() => {
    const el = containerRef.current
    if (!el) return

    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting && renderedRef.current && textLines.length === 0) {
            void loadText(true)
          }
        }
      },
      { rootMargin: `${OCR_NEAR_PX}px 0px ${OCR_NEAR_PX}px 0px` },
    )

    observer.observe(el)
    return () => observer.disconnect()
  }, [textLines.length, loadText])

  const displayW = dimensions ? Math.floor(dimensions.width * zoom) : undefined
  const displayH = dimensions ? Math.floor(dimensions.height * zoom) : undefined

  return (
    <div
      ref={containerRef}
      data-page-number={pageNum}
      className="relative my-4 flex shrink-0 justify-center overflow-hidden border border-line-strong/30 bg-white shadow-md rounded-none"
      style={{
        width: displayW ? `${displayW}px` : 'auto',
        height: displayH ? `${displayH}px` : 'auto',
        minHeight: displayH ? `${displayH}px` : '800px',
        maxWidth: '100%',
      }}
    >
      <canvas ref={canvasRef} className="block h-full w-full select-none bg-white" />
      {/* 查找命中：铺在画布上、文字层下，不挡选择与点击 */}
      {find?.quads.map((q, i) => (
        <div
          key={`find-${i}`}
          className={
            'pointer-events-none absolute z-[9] rounded-[1px] ' +
            (i === find.activeIndex ? 'pdf-find-hit-active' : 'pdf-find-hit')
          }
          style={{
            left: `${(q.x * 100).toFixed(3)}%`,
            top: `${(q.y * 100).toFixed(3)}%`,
            width: `${(q.width * 100).toFixed(3)}%`,
            height: `${(q.height * 100).toFixed(3)}%`,
          }}
        />
      ))}
      {/* 「了解」留下的透明热区：不挡阅读，鼠标经过时由外层浮窗给出解释 */}
      {explanations?.map((it) => (
        <div
          key={it.id}
          className="absolute z-[11] cursor-help bg-transparent transition-colors hover:bg-seal/5 hover:shadow-[0_0_0_1px_rgba(180,60,40,0.35)_inset]"
          style={{
            left: `${it.left}%`,
            top: `${it.top}%`,
            width: `${it.width}%`,
            height: `${it.height}%`,
          }}
          onMouseEnter={(e) =>
            onExplainHover?.(it.text, e.clientX, e.clientY, 'understand', undefined, e.currentTarget.getBoundingClientRect())
          }
          onMouseLeave={() => onExplainHover?.(null, 0, 0)}
        />
      ))}
      {/* 划词标注：必须压在文字层上（z-12 > 文字层 z-10）。OCR 挂贴虽然字是透明的，
          但它的容器是 pointer-events-auto，标记若在它下面，onMouseEnter 永远收不到，
          鼠标经过就不会有对应 tip。无关联注解的标记仍是 pointer-events-none，不挡选字。 */}
      {marks?.map((m) => {
        const linkedAnno =
          m.note
            ? m
            : marks.find(
                (x) => x.id !== m.id && x.pageNum === m.pageNum && x.text === m.text && !!x.note,
              )
        const linked = linkedAnno?.note ?? ''
        const hoverKind: 'note' | 'understand' = m.kind === 'understand' ? 'understand' : 'note'
        return m.rects.map((r, i) => {
          const hoverable = !!linked
          return (
            <div
              key={`${m.id}-${i}`}
              className={`absolute z-[12] annot-hl annot-hl-${m.kind} ${
                hoverable ? 'cursor-help' : 'pointer-events-none'
              }`}
              aria-label={m.text}
              style={{
                left: `${r.left}%`,
                top: `${r.top}%`,
                width: `${r.width}%`,
                height: `${r.height}%`,
              }}
              onMouseEnter={
                hoverable
                  ? (e) =>
                      onExplainHover?.(
                        linked,
                        e.clientX,
                        e.clientY,
                        hoverKind,
                        linkedAnno?.id,
                        e.currentTarget.getBoundingClientRect(),
                        countFollowUps(linkedAnno?.thread),
                      )
                  : undefined
              }
              onMouseLeave={hoverable ? () => onExplainHover?.(null, 0, 0) : undefined}
            />
          )
        })
      })}
      {/* 文字层：矢量页交给 pdf.js 官方 TextLayer（字形级坐标，选中/复制都准）；
          扫描件没有矢量文本，退回 OCR 挂贴。两者不并存，避免两套 span 叠在一起 */}
      {textLines.length > 0 && !scanned ? (
        <PdfTextLayer pdfDoc={pdfDoc} pageNum={pageNum} zoom={zoom} />
      ) : (
        <OcrTextOverlay
          lines={textLines}
          pageHeight={Math.round((dimensions?.height ?? 842) * zoom)}
          pageWidth={Math.round((dimensions?.width ?? 595) * zoom)}
          debugVisible={showOcrText}
        />
      )}
      {/* debug 矩形层：直接按服务端 box 四值（x,y,w,h 归一化）画框——零中间变换，
          矩形贴原文 = 坐标正确，矩形歪 = 坐标/解析问题（与蓝字层的偏差互相对照） */}
      {showOcrText &&
        textLines.map((l, i) => (
          <div
            key={`ocr-rect-${i}`}
            className="pointer-events-none absolute z-[9] border border-amber-400/90 bg-amber-300/10"
            style={{
              left: `${(l.bbox.x * 100).toFixed(3)}%`,
              top: `${(l.bbox.y * 100).toFixed(3)}%`,
              width: `${(l.bbox.width * 100).toFixed(3)}%`,
              height: `${(l.bbox.height * 100).toFixed(3)}%`,
            }}
          />
        ))}
    </div>
  )
})
