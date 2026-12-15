/**
 * Host for the global floating resource explorer: manages its own open / close, takes no page
 * layout, and does not push this state into LearnWorkspace.
 *
 * Two entries:
 * - The top bar button dispatches `moji:toggle-explorer`;
 * - The shortcut `view.explorer` (default Alt+R, rebindable in Settings → Input).
 *
 * The floating window drags freely; its size and position are persisted by
 * FloatingResourceExplorer. Enter / exit animations are CSS keyframes, directed toward the
 * side nearest the window center; it is removed from the DOM only after the collapse
 * animation ends.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import type { LearnStore } from '../../../learn/types'
import type { TabRef } from '../../../learn/types'
import { useShortcut } from '../../../lib/useShortcut'
import { renameGoalInStore } from '../../../learn/v4/goalOps'
import FloatingResourceExplorer from './FloatingResourceExplorer'

export const TOGGLE_EXPLORER_EVENT = 'moji:toggle-explorer'

/** Collapse animation 190ms; keep 30ms extra so the DOM is not torn down before the animation finishes */
const CLOSE_MS = 220

export interface GlobalResourceExplorerProps {
  store: LearnStore
  onOpenTab: (ref: TabRef) => void
  /** Active tab (preview) entry; falls back to a normal open when absent */
  onPreviewTab?: (ref: TabRef) => void
  onNewGoal: () => void
  /** Study-goal context menu: after rename persists, hand the new store back to the host */
  onStoreChange?: (store: LearnStore) => void
  /** Study-goal context menu or inline delete button: deletion goes through the upper-layer confirm flow */
  onDeleteGoal?: (goalId: string) => void
  onToast?: (msg: string) => void
  /** Report open / close state to the top bar, used to highlight the button's active state */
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

  // Inline goal rename: store persistence and toast converge here; the host only receives the new store back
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
        // Press again during exit: undo the collapse and slide back from the current position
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

  // Global shortcuts go through the lib/shortcuts registry: default Alt+R, rebindable under Settings → Input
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
