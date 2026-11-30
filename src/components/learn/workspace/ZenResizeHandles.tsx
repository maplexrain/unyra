import { useCallback, useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { t } from '../../../i18n'
import { clampDocReaderWidth, docReaderWidthLimits } from './docReaderWidth'

/**
 * 正文直接容器（.doc-measure）内部的可拖拽虚线边框：纯净阅读与非纯净模式都可用。
 *
 * 位于满宽溢出滚动容器（overflow-y-auto）内部，边框跟随正文列自适应延伸；
 * 左右两边均可拖拽并镜像对称调整正文列宽度。
 * 宽度上限是**容器宽的 100% - 400px**：两侧各留约 200px，给文档外那列竖排划词菜单落脚，
 * 否则菜单会压到正文上。宽度下限固定 **800px**，且最小宽度压过最大宽度：容器不够宽时
 * 保 800 并让滚动容器横向滚动，不把正文压缩到 800 以下。
 */
export default function ZenResizeHandles() {
  const [dragging, setDragging] = useState(false)
  const [hudWidth, setHudWidth] = useState(1000)
  const hudRef = useRef<HTMLSpanElement | null>(null)
  const dragRef = useRef<{
    side: 'left' | 'right'
    startX: number
    startWidth: number
    currentWidth: number
    maxWidth: number
    minWidth: number
  } | null>(null)

  const onPointerDown = useCallback((e: React.PointerEvent, side: 'left' | 'right') => {
    e.preventDefault()
    e.stopPropagation()

    const measure = (e.currentTarget as HTMLElement).parentElement
    const container = measure?.parentElement
    if (!measure || !container) return

    // 以正文列的实际渲染宽度为起点：非纯净模式下它可能还停在默认的 1000px 上限，
    // 而不是上次拖出来的 --zen-width。
    const startWidth = Math.round(measure.getBoundingClientRect().width)
    const limits = docReaderWidthLimits(container.clientWidth)
    // 第一次拖动才让“用户定过的宽度”接管排版；在那之前非纯净模式保持默认最大宽度。
    document.documentElement.dataset.docResized = 'true'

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
    document.documentElement.dataset.zenResizing = 'true'

    let rafId = 0
    let pendingWidth = dragRef.current?.currentWidth ?? 1000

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
          if (dragRef.current) {
            document.documentElement.style.setProperty('--zen-width', `${dragRef.current.currentWidth}px`)
          }
        })
      }
    }

    const onPointerUp = () => {
      if (rafId) {
        window.cancelAnimationFrame(rafId)
        rafId = 0
      }
      const state = dragRef.current
      if (state) {
        // 确保最终宽度精确落盘并更新至样式
        document.documentElement.style.setProperty('--zen-width', `${state.currentWidth}px`)
        try {
          localStorage.setItem('moji:zen-width', String(state.currentWidth))
        } catch {}
      }
      dragRef.current = null
      delete document.documentElement.dataset.zenResizing
      setDragging(false)
      document.body.style.cursor = prevCursor
      document.body.style.userSelect = prevSelect
    }

    window.addEventListener('pointermove', onPointerMove)
    window.addEventListener('pointerup', onPointerUp)
    window.addEventListener('pointercancel', onPointerUp)

    return () => {
      window.removeEventListener('pointermove', onPointerMove)
      window.removeEventListener('pointerup', onPointerUp)
      window.removeEventListener('pointercancel', onPointerUp)
      delete document.documentElement.dataset.zenResizing
      document.body.style.cursor = prevCursor
      document.body.style.userSelect = prevSelect
    }
  }, [dragging])

  return (
    <>
      {/* 左侧可拖拽虚线手柄 */}
      <div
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
