import { useCallback, useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { t } from '../../../i18n'
import { clampDocReaderWidth, DOC_READER_DEFAULT_WIDTH, docReaderWidthLimits } from './docReaderWidth'

/**
 * 正文直接容器（.doc-measure）内部的可拖拽虚线边框：纯净阅读与非纯净模式都可用。
 *
 * 位于满宽溢出滚动容器（overflow-y-auto）内部，边框跟随正文列自适应延伸；
 * 左右两边均可拖拽并镜像对称调整正文列宽度。
 * 宽度上限是**容器宽的 100% - 400px**：两侧各留约 200px，给文档外那列竖排划词菜单落脚，
 * 否则菜单会压到正文上。宽度下限固定 **800px**，且最小宽度压过最大宽度：容器不够宽时
 * 保 800 并让滚动容器横向滚动，不把正文压缩到 800 以下。
 *
 * ## 宽度写在哪里（性能上的要害）
 *
 * 只写**这一列自己的行内 `width` / `max-width`**，不写 `<html>`，也不走自定义属性。
 *
 * 早先的写法是在 `document.documentElement` 上设 `--zen-width` 并挂 `data-doc-resized`：
 * 自定义属性默认继承，根上一改，整棵文档树（大文档八万个节点）都要重算样式——
 * 性能记录里每次 `UpdateLayoutTree` 约 300ms、拖动时一帧一次，就是那次「拖边框卡成幻灯片」。
 * 后来改成 `@property inherits: false` + 只写在正文列自己身上，实测仍然会让正文子树
 * 重算样式（合成文档 1.4 万节点也要 39ms/帧）；换成行内 `width` 后，样式重算只剩这一列自己
 * （个位数元素、亚毫秒），拖动时每帧只剩列宽变化必然带来的排版。
 *
 * 宽度仍然是一份全局偏好：落盘在 localStorage，松手时用一条 window 事件通知其它已挂载的
 * 文档列（被 keepalive 的页签）各自写自己的行内宽度；新挂载的列在 mount 时读回来。
 */
const ZEN_WIDTH_KEY = 'moji:zen-width'
const ZEN_WIDTH_EVENT = 'moji:zen-width'

function readSavedWidth(): number | null {
  try {
    const raw = localStorage.getItem(ZEN_WIDTH_KEY)
    if (!raw) return null
    const width = Number(raw)
    return Number.isFinite(width) && width > 0 ? Math.round(width) : null
  } catch {
    return null
  }
}

/**
 * 宽度写成这一列自己的行内 width / max-width。
 *
 * 为什么不写自定义属性：即便是注册过 `inherits: false` 的 `--zen-width`，Blink 改它时
 * 仍会把整棵正文子树标脏（实测 1.4 万节点 39ms/帧、真实文档 300ms/帧）；行内 `width`
 * 只把这一列标脏，样式重算降到个位数元素。上限 `calc(100% - 400px)` 与 `.doc-measure`
 * 的默认规则一致；容器窄于 1020 时由 @container 的 `!important` 压回满宽。
 */
function applyZenWidth(measure: HTMLElement | null, width: number): void {
  if (!measure) return
  measure.style.setProperty('width', `${Math.round(width)}px`)
  measure.style.setProperty('max-width', 'calc(100% - 400px)')
}

/** 从手柄往上找它所属的正文列（手柄是正文列的直接子元素） */
function measureOf(handle: HTMLElement | null): HTMLElement | null {
  return handle?.parentElement?.closest<HTMLElement>('.doc-measure.doc-reader') ?? null
}

export default function ZenResizeHandles() {
  const [dragging, setDragging] = useState(false)
  const [hudWidth, setHudWidth] = useState(DOC_READER_DEFAULT_WIDTH)
  const hudRef = useRef<HTMLSpanElement | null>(null)
  /** 左手柄：只用来定位「我属于哪一列」 */
  const leftHandleRef = useRef<HTMLDivElement | null>(null)
  const measureRef = useRef<HTMLElement | null>(null)
  const dragRef = useRef<{
    side: 'left' | 'right'
    startX: number
    startWidth: number
    currentWidth: number
    maxWidth: number
    minWidth: number
  } | null>(null)

  /*
   * 挂载时把上次拖出来的宽度贴回这一列（此前只在拖动过程中写，重启后其实没有恢复过），
   * 并订阅其它文档列的宽度变化。
   */
  useEffect(() => {
    measureRef.current = measureOf(leftHandleRef.current)
    const saved = readSavedWidth()
    if (saved !== null) {
      const measure = measureRef.current
      if (measure) {
        // 首帧直接落位，不要从 100% 滑到保存宽度
        measure.style.setProperty('transition', 'none', 'important')
        applyZenWidth(measure, saved)
        requestAnimationFrame(() => measure.style.removeProperty('transition'))
      }
      setHudWidth(saved)
    }
    const onWidth = (e: Event) => {
      const width = (e as CustomEvent<number>).detail
      if (Number.isFinite(width)) applyZenWidth(measureRef.current, width)
    }
    window.addEventListener(ZEN_WIDTH_EVENT, onWidth)
    return () => window.removeEventListener(ZEN_WIDTH_EVENT, onWidth)
  }, [])

  const onPointerDown = useCallback((e: React.PointerEvent, side: 'left' | 'right') => {
    e.preventDefault()
    e.stopPropagation()

    const measure = measureOf(e.currentTarget as HTMLElement)
    const container = measure?.parentElement
    if (!measure || !container) return

    // 以正文列的实际渲染宽度为起点：它可能被容器上限压窄，而不是上次存下的宽度。
    const startWidth = Math.round(measure.getBoundingClientRect().width)
    const limits = docReaderWidthLimits(container.clientWidth)
    measureRef.current = measure
    // 拖动期间不要过渡：宽度跟手，松手后把过渡还给 CSS（见下面的 onPointerUp）
    measure.style.setProperty('transition', 'none', 'important')

    dragRef.current = {
      side,
      startX: e.clientX,
      startWidth,
      currentWidth: startWidth,
      maxWidth: limits.maxWidth,
      minWidth: limits.minWidth,
    }
    setHudWidth(startWidth)
    setDragging(true)
  }, [])

  useEffect(() => {
    if (!dragging) return

    const prevCursor = document.body.style.cursor
    const prevSelect = document.body.style.userSelect
    document.body.style.cursor = 'ew-resize'
    document.body.style.userSelect = 'none'

    let rafId = 0
    let pendingWidth = dragRef.current?.currentWidth ?? DOC_READER_DEFAULT_WIDTH

    const onPointerMove = (e: PointerEvent) => {
      const state = dragRef.current
      if (!state) return

      const delta = e.clientX - state.startX
      const mult = state.side === 'right' ? 2 : -2
      pendingWidth = clampDocReaderWidth(
        state.startWidth + delta * mult,
        { minWidth: state.minWidth, maxWidth: state.maxWidth },
      )
      state.currentWidth = pendingWidth

      // HUD 实时更新文本，无需等待
      if (hudRef.current) {
        hudRef.current.textContent = `${pendingWidth}px`
      }

      // 将 DOM 样式更新合并到下一帧 requestAnimationFrame，避免高采样率鼠标事件泛滥导致排版抖动
      if (!rafId) {
        rafId = window.requestAnimationFrame(() => {
          rafId = 0
          const state = dragRef.current
          if (state) applyZenWidth(measureRef.current, state.currentWidth)
        })
      }
    }

    const finish = () => {
      if (rafId) {
        window.cancelAnimationFrame(rafId)
        rafId = 0
      }
      const state = dragRef.current
      const measure = measureRef.current
      if (state) {
        // 确保最终宽度精确落盘并更新至样式
        applyZenWidth(measure, state.currentWidth)
        try {
          localStorage.setItem(ZEN_WIDTH_KEY, String(state.currentWidth))
        } catch {}
        // 其它还挂着的文档列（keepalive 的页签）各写各的行内宽度：一次事件，不碰根节点
        window.dispatchEvent(new CustomEvent(ZEN_WIDTH_EVENT, { detail: state.currentWidth }))
      }
      measure?.style.removeProperty('transition')
      dragRef.current = null
      setDragging(false)
      document.body.style.cursor = prevCursor
      document.body.style.userSelect = prevSelect
    }

    window.addEventListener('pointermove', onPointerMove)
    window.addEventListener('pointerup', finish)
    window.addEventListener('pointercancel', finish)

    return () => {
      window.removeEventListener('pointermove', onPointerMove)
      window.removeEventListener('pointerup', finish)
      window.removeEventListener('pointercancel', finish)
      measureRef.current?.style.removeProperty('transition')
      document.body.style.cursor = prevCursor
      document.body.style.userSelect = prevSelect
    }
  }, [dragging])

  return (
    <>
      {/* 左侧可拖拽虚线手柄 */}
      <div
        ref={leftHandleRef}
        onPointerDown={(e) => onPointerDown(e, 'left')}
        className="zen-resize-handle group/zen-l absolute -left-3 top-0 bottom-0 z-20 w-6 cursor-ew-resize select-none flex items-center justify-center"
        title={t('拖拽调整阅读宽度（镜像对称）')}
      >
        <div
          className={`h-full w-0 border-l border-dashed transition-colors ${
            dragging ? 'border-seal' : 'border-line-strong/60 group-hover/zen-l:border-seal'
          }`}
        />
      </div>

      {/* 右侧可拖拽虚线手柄 */}
      <div
        onPointerDown={(e) => onPointerDown(e, 'right')}
        className="zen-resize-handle group/zen-r absolute -right-3 top-0 bottom-0 z-20 w-6 cursor-ew-resize select-none flex items-center justify-center"
        title={t('拖拽调整阅读宽度（镜像对称）')}
      >
        <div
          className={`h-full w-0 border-r border-dashed transition-colors ${
            dragging ? 'border-seal' : 'border-line-strong/60 group-hover/zen-r:border-seal'
          }`}
        />
      </div>

      {/* 拖拽时的全屏遮罩与 HUD 指示器 */}
      {dragging &&
        createPortal(
          <>
            <div className="fixed inset-0 z-[99] cursor-ew-resize select-none" />
            <div className="pointer-events-none fixed bottom-10 left-1/2 -translate-x-1/2 z-[100] flex items-center gap-2 rounded-lg border border-line-strong bg-card/95 px-3 py-1.5 shadow-[0_8px_24px_rgba(31,27,23,0.18)] text-[12px] tabular-nums text-ink-strong backdrop-blur-xs">
              <span className="text-ink-faint">{t('阅读宽度')}</span>
              <span ref={hudRef} className="font-semibold text-seal">
                {hudWidth}px
              </span>
            </div>
          </>,
          document.body,
        )}
    </>
  )
}
