/**
 * 全局浮动资源管理器的宿主：自己管理开 / 关，不占页面布局，也不把这些状态塞进 LearnWorkspace。
 *
 * 入口有两个：
 * - 顶栏按钮派发 `moji:toggle-explorer`；
 * - 快捷键 `view.explorer`（默认 Alt+R，设置 → 输入里可改键）。
 *
 * 浮窗本身自由拖动，尺寸和位置由 FloatingResourceExplorer 持久化。
 * 进退场都由 CSS 关键帧完成，方向是「离窗口中心最近的那一侧」；收起动画结束后才从 DOM 摘掉。
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import type { LearnStore } from '../../../learn/types'
import type { TabRef } from '../../../learn/types'
import { useShortcut } from '../../../lib/useShortcut'
import { renameGoalInStore } from '../../../learn/v4/goalOps'
import FloatingResourceExplorer from './FloatingResourceExplorer'

export const TOGGLE_EXPLORER_EVENT = 'moji:toggle-explorer'

/** 收起动画 190ms；多留 30ms，避免动画没走完就拆 DOM */
const CLOSE_MS = 220

export interface GlobalResourceExplorerProps {
  store: LearnStore
  onOpenTab: (ref: TabRef) => void
  /** 活动页签（预览）入口；不给就退回普通打开 */
  onPreviewTab?: (ref: TabRef) => void
  onNewGoal: () => void
  /** 学习目标右键菜单：重命名落盘后把新 store 交回宿主 */
  onStoreChange?: (store: LearnStore) => void
  /** 学习目标右键菜单或行内删除按钮：删除由上层走确认流 */
  onDeleteGoal?: (goalId: string) => void
  onToast?: (msg: string) => void
  /** 开关状态回报顶栏，用作按钮的打开态高亮 */
  onOpenChange?: (open: boolean) => void
}

export default function GlobalResourceExplorer({
  store,
  onOpenTab,
  onPreviewTab,
  onNewGoal,
  onStoreChange,
  onDeleteGoal,
  onToast,
  onOpenChange,
}: GlobalResourceExplorerProps) {
  const [open, setOpen] = useState(false)
  const [closing, setClosing] = useState(false)
  const hideTimer = useRef<number | null>(null)
  const toggleRef = useRef<() => void>(() => {})

  // 目标行内重命名：store 落盘与 toast 都在这里收口，宿主只负责把新 store 接回去
  const renameGoal = useCallback((goalId: string, title: string) => {
    const r = renameGoalInStore(store, goalId, title)
    if (r.ok) onStoreChange?.(r.store)
    else onToast?.(r.error)
  }, [store, onStoreChange, onToast])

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
    onOpenChange?.(open && !closing)
  }, [open, closing, onOpenChange])

  // 全局快捷键统一走 lib/shortcuts 注册表：默认 Alt+R，用户可在「设置 → 输入」改键
  useShortcut('view.explorer', { down: () => toggleRef.current() })

  useEffect(() => {
    const onToggle = () => toggleRef.current()
    window.addEventListener(TOGGLE_EXPLORER_EVENT, onToggle)
    return () => {
      window.removeEventListener(TOGGLE_EXPLORER_EVENT, onToggle)
      clearHide()
    }
  }, [clearHide])

  return (
    <FloatingResourceExplorer
      store={store}
      open={open}
      closing={closing}
      onCollapse={close}
      onNewGoal={onNewGoal}
      onRenameGoal={renameGoal}
      onDeleteGoal={onDeleteGoal}
      onOpenGoal={(gid) => onOpenTab({ kind: 'agentTeam', goalId: gid })}
      onOpenTab={onOpenTab}
      onPreviewTab={onPreviewTab}
      onToast={onToast}
    />
  )
}
