/**
 * 分栏预览 → 编辑栏的选区联动（单向：在阅读栏里选，编辑栏跟过去）。
 *
 * 为什么不用全局事件：分屏可以同时开好几份文档，广播出去会让别的编辑器跟着滚。
 * 这里发的是**这一对分栏**自己的通道——LiveSplitPreview 建一条，套在源码那一栏上，
 * 只有这一栏里的 SourceEditor 收得到（见 editor/LiveSplitPreview 的 Provider）。
 *
 * 传的是 surface 文本区间（见 lib/contentSurface），不是文字：同一个词出现几回时，
 * 只有区间能指到用户真正划的那一处。
 */
import { createContext } from 'react'

export interface PreviewSelectionSpan {
  start: number
  end: number
}

type Listener = (span: PreviewSelectionSpan) => void

export interface PreviewSelectionLink {
  subscribe: (listener: Listener) => () => void
  emit: (span: PreviewSelectionSpan) => void
}

export function createPreviewSelectionLink(): PreviewSelectionLink {
  const listeners = new Set<Listener>()
  return {
    subscribe(listener) {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
    emit(span) {
      if (span.end <= span.start) return
      for (const listener of listeners) {
        try {
          listener(span)
        } catch (err) {
          console.warn('[previewSelectionLink] listener failed', err)
        }
      }
    },
  }
}

/** 一对分栏自己的通道；没有分栏（单栏编辑）时为 null，编辑器不接任何联动 */
export const PreviewSelectionLinkContext = createContext<PreviewSelectionLink | null>(null)
