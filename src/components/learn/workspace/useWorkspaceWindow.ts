/**
 * Single unified workspace window: resource explorer / topology / question bank / glossary.
 *
 * One open / close state replaces the old independent topology overlay, question-bank overlay,
 * glossary overlay and floating resource explorer. Double Ctrl (plus the existing shortcuts)
 * toggles the window; callers can open it directly on a specific tab for a specific goal.
 * Closing plays the 160ms exit animation before the shell is hidden; the shell stays mounted
 * once opened so the topology camera and selection survive closing / switching tabs.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import type { LearnStore, TabRef } from '../../../learn/types'
import { tabNodeId } from '../../../learn/tabs'
import { nodeById } from '../../../learn/v4/view'
import { t } from '../../../i18n'
import { useDoubleCtrl } from '../../../lib/useDoubleCtrl'
import { useShortcut } from '../../../lib/useShortcut'
import { clearStructFocus, requestStructFocus } from './structFocusStore'

export type WorkspaceWindowView = 'resources' | 'topology' | 'question-bank' | 'glossary'

export interface WorkspaceWindowState {
  /** Goal the window follows; retained after first open (keepalive). */
  goalId: string | null
  view: WorkspaceWindowView
  open: boolean
  closing: boolean
  setView: (view: WorkspaceWindowView) => void
  openView: (goalId: string, view: WorkspaceWindowView, focusNodeId?: string | null) => void
  openTopology: (goalId: string, focusNodeId?: string | null) => void
  openResources: (goalId?: string) => void
  openQuestionBank: (goalId: string) => void
  openGlossary: (goalId: string) => void
  close: () => void
  toggle: () => void
}

function tabOwningNodeId(ref: TabRef | null | undefined): string | null {
  if (!ref) return null
  if ('fileNodeId' in ref && ref.fileNodeId) return ref.fileNodeId
  return tabNodeId(ref)
}

export function useWorkspaceWindow({
  activeTab,
  store,
  activeGoalId,
  onToast,
}: {
  activeTab: { ref: TabRef } | null | undefined
  store: LearnStore
  activeGoalId: string | null
  onToast: (msg: string) => void
}): WorkspaceWindowState {
  const [goalId, setGoalId] = useState<string | null>(null)
  const [view, setViewState] = useState<WorkspaceWindowView>('topology')
  const [open, setOpen] = useState(false)
  const [closing, setClosing] = useState(false)
  const timer = useRef<number | null>(null)

  const cancelClose = useCallback(() => {
    if (timer.current !== null) {
      window.clearTimeout(timer.current)
      timer.current = null
    }
  }, [])

  const openView = useCallback(
    (gid: string, nextView: WorkspaceWindowView, focusNodeId?: string | null) => {
      cancelClose()
      setClosing(false)
      setGoalId(gid)
      setViewState(nextView)
      setOpen(true)
      if (nextView === 'topology') {
        // null = explicitly no focus; undefined = keep the focus request queued by the caller.
        if (focusNodeId === null) clearStructFocus()
        else if (focusNodeId) requestStructFocus(gid, focusNodeId)
      }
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

  const resolveGoal = useCallback(
    (fallbackFirstGoal = false): { gid: string; focusNodeId: string | null } | null => {
      const ref = activeTab?.ref
      const nid = tabOwningNodeId(ref)
      const tabNode = nid ? nodeById(store, nid) : null
      const gid = tabNode?.goalId ?? activeGoalId ?? (fallbackFirstGoal ? store.goals[0]?.id ?? null : null)
      if (!gid) return null
      return { gid, focusNodeId: tabNode?.goalId === gid && nid ? nid : null }
    },
    [activeTab, store, activeGoalId],
  )

  const setView = useCallback((next: WorkspaceWindowView) => {
    setViewState(next)
  }, [])

  const openTopology = useCallback(
    (gid: string, focusNodeId?: string | null) => openView(gid, 'topology', focusNodeId),
    [openView],
  )
  const openQuestionBank = useCallback((gid: string) => openView(gid, 'question-bank'), [openView])
  const openGlossary = useCallback((gid: string) => openView(gid, 'glossary'), [openView])

  const openResources = useCallback(
    (gid?: string) => {
      if (open && view === 'resources' && !closing) {
        close()
        return
      }
      const target = gid ?? resolveGoal(true)?.gid ?? null
      if (!target) {
        onToast(t('Create a learning goal first — the node universe needs one'))
        return
      }
      openView(target, 'resources')
    },
    [open, view, closing, close, resolveGoal, onToast, openView],
  )

  const toggle = useCallback(() => {
    if (open) {
      close()
      return
    }
    const target = resolveGoal()
    if (!target) {
      onToast(t('Create a learning goal first — the node universe needs one'))
      return
    }
    openView(target.gid, view, view === 'topology' ? target.focusNodeId : undefined)
  }, [open, close, resolveGoal, onToast, openView, view])

  useDoubleCtrl(toggle)
  useShortcut('learn.structPopout', { down: () => toggle() })
  useShortcut('view.explorer', { down: () => openResources() })

  return { goalId, view, open, closing, setView, openView, openTopology, openResources, openQuestionBank, openGlossary, close, toggle }
}
