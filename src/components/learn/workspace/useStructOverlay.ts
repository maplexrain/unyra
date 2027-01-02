/**
 * Open / close state for the node-universe overlay.
 *
 * The structure page is gone; the overlay's entry is now shared by three places:
 * double-click Ctrl, shortcut, top-bar topology button; the old 'open outline' entry
 * also moved here from useTabOpening. Closing does not unmount the DOM — keep it
 * mounted so reopening still has the camera, selection and expanded state; it only
 * marks closing first and plays the 140ms exit (see styles/motion.css), hiding after
 * 160ms.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import type { LearnStore, TabRef } from '../../../learn/types'
import { tabNodeId } from '../../../learn/tabs'
import { nodeById } from '../../../learn/v4/view'
import { t } from '../../../i18n'

export { useGoalWindows } from './useGoalWindows'
import { useDoubleCtrl } from '../../../lib/useDoubleCtrl'
import { useShortcut } from '../../../lib/useShortcut'
import { clearStructFocus, requestStructFocus } from './structFocusStore'

/**
 * Which card the tab actually hangs on: normal document / workspace file look at
 * `tabNodeId`; local / web kinds return null for `tabNodeId`, but when
 * `fileNodeId` exists it is the page of the node itself (e.g. a PDF opened from the
 * file card).
 */
function tabOwningNodeId(ref: TabRef | null | undefined): string | null {
  if (!ref) return null
  if ('fileNodeId' in ref && ref.fileNodeId) return ref.fileNodeId
  return tabNodeId(ref)
}

export interface StructOverlayState {
  /** The goal this overlay corresponds to; retained after first open (keepalive, closing does not unmount) */
  goalId: string | null
  /** Whether the overlay is actually shown to the user (still false during closing) */
  open: boolean
  /** Playing the exit animation; the host keeps the DOM accordingly */
  closing: boolean
  /**
   * Open directly for a specified goal (old outline-type entries go here); the second
   * argument is the node to aim at. `null` = explicitly no focus (keep last camera),
   * `undefined` = keep the focus request the caller has already queued.
   */
  openGoal: (goalId: string, focusNodeId?: string | null) => void
  /** Close: animate first, hide after (keep mount and camera) */
  close: () => void
  /** Shared by double-click Ctrl / shortcut / top-bar button */
  toggle: () => void
}

export function useStructOverlay({
  activeTab,
  store,
  activeGoalId,
  onToast,
}: {
  activeTab: { ref: TabRef } | null | undefined
  store: LearnStore
  activeGoalId: string | null
  onToast: (msg: string) => void
}): StructOverlayState {
  const [goalId, setGoalId] = useState<string | null>(null)
  const [open, setOpen] = useState(false)
  const [closing, setClosing] = useState(false)
  const timer = useRef<number | null>(null)

  const cancelClose = useCallback(() => {
    if (timer.current !== null) {
      window.clearTimeout(timer.current)
      timer.current = null
    }
  }, [])

  const openGoal = useCallback(
    (gid: string, focusNodeId?: string | null) => {
      cancelClose()
      setClosing(false)
      setGoalId(gid)
      setOpen(true)
      // null means this open explicitly carries no focus (the current tab belongs to no node); clear the old request so the camera stays put;
      // undefined means the caller has already queued the focus request itself (e.g. web 'generate node'); do not rush to clear it.
      if (focusNodeId === null) clearStructFocus()
      else if (focusNodeId) requestStructFocus(gid, focusNodeId)
    },
    [cancelClose],
  )

  const close = useCallback(() => {
    if (!open || closing) return
    cancelClose()
    setOpen(false)
    setClosing(true)
    timer.current = window.setTimeout(() => {
      timer.current = null
      setClosing(false)
    }, 160)
  }, [open, closing, cancelClose])

  useEffect(() => cancelClose, [cancelClose])

  const toggle = useCallback(() => {
    if (open) {
      close()
      return
    }
    const ref = activeTab?.ref
    const nid = tabOwningNodeId(ref)
    const tabNode = nid ? nodeById(store, nid) : null
    const gid = tabNode?.goalId ?? activeGoalId
    if (!gid) {
      onToast(t('Create a learning goal first — the node universe needs one'))
      return
    }
    openGoal(gid, tabNode?.goalId === gid && nid ? nid : null)
  }, [open, close, openGoal, activeTab, store, activeGoalId, onToast])

  useDoubleCtrl(toggle)
  useShortcut('learn.structPopout', { down: toggle })

  return { goalId, open, closing, openGoal, close, toggle }
}
