/*
 * This file owns: undo (Ctrl+Z) for delete operations; the explorer and node-universe
 * canvas share this one stack.
 *
 * Split: 'what to capture before deletion' is the data layer's job (learn/undo, checked
 * item by item against each delete function's cascade); here we only hold that stack,
 * register Ctrl+Z, and write the restore back into the store. Delete-type actions call
 * pushUndo before acting (passing the store **before** deletion — capture relies on the
 * old reference); Ctrl+Z pops the top of the stack and restores it as-is.
 *
 * It only covers deletes in the UI (after the confirm dialog / the few canvas trash-can
 * actions): things the agent deletes via api.node.delete are not on **this** stack — that
 * side's accidental deletes are covered by conversation context and the confirmation
 * chain.
 */

import { useCallback, useEffect, useRef } from 'react'
import type { LearnStore } from '../../../learn/types'
import { applyUndo, type ExplorerUndo } from '../../../learn/undo'

export interface ExplorerUndoDeps {
  getLatest: () => LearnStore
  set: (s: LearnStore) => void
  onToast: (msg: string) => void
}

/** Undo stack depth: explorer deletes are not high-frequency, 25 steps is more than enough */
const UNDO_LIMIT = 25

export function useExplorerUndo({ getLatest, set, onToast }: ExplorerUndoDeps) {
  const stack = useRef<ExplorerUndo[]>([])

  /** Delete-type actions call this **before** acting (the entry is captured from the store at that moment by learn/undo's capture*) */
  const pushUndo = useCallback((entry: ExplorerUndo) => {
    stack.current.push(entry)
    if (stack.current.length > UNDO_LIMIT) stack.current.shift()
  }, [])

  const undo = useCallback(() => {
    const entry = stack.current.pop()
    if (!entry) return
    const r = applyUndo(getLatest(), entry)
    if (r.ok) set(r.store)
    onToast(r.message)
  }, [getLatest, set, onToast])

  /*
   * Ctrl+Z: a **bubbling** listener on window plus a target guard.
   *
   * We do not use lib/shortcuts's registry: that one intercepts at the capture phase and
   * preventDefaults on hit — the source editor textarea's native undo would be killed on
   * the spot. Here the event bubbles first; we only take it over when 'the target is not an
   * input / editable element and the stack actually has something'. The super document runs
   * in an iframe; keyboard events never reach this window, so the two sides' undo are
   * independent.
   */
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.altKey || e.shiftKey) return
      if (e.key.toLowerCase() !== 'z') return
      const target = e.target as HTMLElement | null
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)) return
      if (!stack.current.length) return
      e.preventDefault()
      undo()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [undo])

  return { pushUndo, undo }
}
