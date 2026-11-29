/**
 * 全局浮动资源管理器的宿主：自己管理开 / 关，不占页面布局，也不把这些状态塞进 LearnWorkspace。
 *
 * 入口有两个：
 * - 顶栏按钮派发 `moji:toggle-explorer`；
 * - `Alt+1`（capture 阶段接，避免被输入框 / Vim 命令先吞）。
 *
 * 浮窗本身自由拖动，尺寸和位置由 FloatingResourceExplorer 持久化。
 * 进退场都由 CSS 关键帧完成，方向是「离窗口中心最近的那一侧」；收起动画结束后才从 DOM 摘掉。
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import type { LearnStore } from '../../../learn/types'
import type { TabRef } from '../../../learn/types'
import FloatingResourceExplorer from './FloatingResourceExplorer'

export const TOGGLE_EXPLORER_EVENT = 'moji:toggle-explorer'

/** 收起动画 190ms；多留 30ms，避免动画没走完就拆 DOM */
const CLOSE_MS = 220

export interface GlobalResourceExplorerProps {
  store: LearnStore
  onOpenTab: (ref: TabRef) => void
  onNewGoal: () => void
  onToast?: (msg: string) => void
}

export default function GlobalResourceExplorer({
  store,
  onOpenTab,
  onNewGoal,
  onToast,
}: GlobalResourceExplorerProps) {
  const [open, setOpen] = useState(false)
  const [closing, setClosing] = useState(false)
  const hideTimer = useRef<number | null>(null)
  const toggleRef = useRef<() => void>(() => {})

  const clearHide = useCallback(() => {
    if (hideTimer.current !== null) {
      window.clearTimeout(hideTimer.current)
      hideTimer.current = null
    }
  }, [])

  const close = useCallback(() => {
    clearHide()
    setClosing(true)
    hideTimer.current = window.setTimeout(() => {
      hideTimer.current = null
      setOpen(false)
      setClosing(false)
    }, CLOSE_MS)
  }, [clearHide])

  const toggle = useCallback(() => {
    if (open) {
      if (closing) {
        // 出场途中再按一次：撤销收起，从当前位置滑回来
        clearHide()
        setClosing(false)
        return
      }
      close()
      return
    }
    clearHide()
    setClosing(false)
    setOpen(true)
  }, [open, closing, clearHide, close])

  useEffect(() => {
    toggleRef.current = toggle
  }, [toggle])

  useEffect(() => {
    const onToggle = () => toggleRef.current()
    const onKey = (e: KeyboardEvent) => {
      if (!e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return
      if (e.code !== 'Digit1' && e.key !== '1') return
      e.preventDefault()
      e.stopPropagation()
      toggleRef.current()
    }
    window.addEventListener(TOGGLE_EXPLORER_EVENT, onToggle)
    window.addEventListener('keydown', onKey, true)
    return () => {
      window.removeEventListener(TOGGLE_EXPLORER_EVENT, onToggle)
      window.removeEventListener('keydown', onKey, true)
      clearHide()
    }
  }, [clearHide])

  return (
    <FloatingResourceExplorer
      store={store}
      open={open}
      closing={closing}
      onCollapse={close}
      onClose={close}
      onNewGoal={onNewGoal}
      onOpenGoal={(gid) => onOpenTab({ kind: 'agentTeam', goalId: gid })}
      onOpenTab={onOpenTab}
      onToast={onToast}
    />
  )
}
