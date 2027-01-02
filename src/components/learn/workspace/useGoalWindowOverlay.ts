/**
 * Open / close state for a goal-bound floating window (question bank / glossary), matching
 * StructOverlay's keep-alive exit: closing plays the 160ms exit animation, then hides.
 */
import { useCallback, useEffect, useRef, useState } from 'react'

export interface GoalWindowOverlayState {
  goalId: string | null
  open: boolean
  closing: boolean
  openGoal: (goalId: string) => void
  close: () => void
  toggle: (goalId: string) => void
}

export function useGoalWindowOverlay(): GoalWindowOverlayState {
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
    (gid: string) => {
      cancelClose()
      setClosing(false)
      setGoalId(gid)
      setOpen(true)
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

  const toggle = useCallback(
    (gid: string) => {
      if (open && goalId === gid) close()
      else openGoal(gid)
    },
    [open, goalId, close, openGoal],
  )

  useEffect(() => cancelClose, [cancelClose])

  return { goalId, open, closing, openGoal, close, toggle }
}
