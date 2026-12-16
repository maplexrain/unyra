import { useCallback, useEffect, useRef, useState } from 'react'

/**
 * In/out motion for overlays and dialogs: animation belongs to CSS, when to actually
 * unmount belongs to React.
 *
 * Why these two hooks are needed: conditional rendering (`{open && <div/>}`) rips the
 * node out of the DOM the instant it closes, so the exit animation never gets a chance
 * to play — menus just vanish with a snap. Pure CSS can't delete the element after the
 * animation either, so this takes over the timing: first mark 'exiting', then unmount /
 * call the real close after the animation duration passes.
 *
 * The two durations must match the animation durations in index.css (.moji-out /
 * .moji-dialog-out).
 */
export const EXIT_MS = 130

/**
 * For overlays: hand the expanded state to this hook; on close, play the exit animation
 * before unmounting.
 *
 * It owns open itself rather than receiving it from outside: exit waits for a timer,
 * and if open were driven by external state we'd need an effect to sync 'closed outside
 * → I should start the animation now', and setState in an effect adds an extra render
 * pass (and trips react-hooks rules). State driven by events is more direct: whoever
 * calls setOpen triggers this timing sequence.
 *
 * - `open`: logical expanded state (clicking outside, Esc both use it)
 * - `mounted`: whether to render
 * - `closing`: use the enter class set or the exit one
 */
export function usePresence(
  initial = false,
  exitMs = EXIT_MS,
): { open: boolean; setOpen: (next: boolean) => void; mounted: boolean; closing: boolean } {
  const [open, setOpenState] = useState(initial)
  const [mounted, setMounted] = useState(initial)
  const [closing, setClosing] = useState(false)
  const timer = useRef<number | null>(null)

  const setOpen = useCallback(
    (next: boolean) => {
      // Reopened halfway through exiting: cancel the unmount and go straight back to the enter state
      if (timer.current !== null) {
        window.clearTimeout(timer.current)
        timer.current = null
      }
      setOpenState(next)
      if (next) {
        setMounted(true)
        setClosing(false)
        return
      }
      // Never rendered at all (e.g. first mount with a 'closed' initial value): no need to play an exit
      setClosing(true)
      timer.current = window.setTimeout(() => {
        timer.current = null
        setMounted(false)
        setClosing(false)
      }, exitMs)
    },
    [exitMs],
  )

  // Clear the pending timer when the component unmounts
  useEffect(
    () => () => {
      if (timer.current !== null) window.clearTimeout(timer.current)
    },
    [],
  )

  return { open, setOpen, mounted, closing }
}

/**
 * For dialogs: swap `onClose` for `close`, playing the exit animation before really
 * closing.
 *
 * Mask click, Esc, the top-right close button, and close-after-save should all go through
 * `close` — miss one and that path vanishes with a snap, inconsistent with the others.
 *
 * `leaveThen` is the generic version of the same timing: some actions already make the
 * parent remove the dialog (e.g. 'save and close' writes data first, and the parent
 * unmounts right after); for those use `leaveThen(() => save())`, letting the animation
 * finish before touching the data.
 *
 * A callback returning `false` means 'this round didn't go through': exit is reverted and
 * the dialog stays put, so it can be submitted again later. Used for 'validate first;
 * don't close if it fails' cases (see NoteDialog's save).
 */
export function useLeaving(
  onClose: () => void,
  exitMs = EXIT_MS,
): { leaving: boolean; close: () => void; leaveThen: (fn: () => boolean | void) => void } {
  const [leaving, setLeaving] = useState(false)
  const fired = useRef(false)
  const timer = useRef<number | null>(null)

  const leaveThen = useCallback(
    (fn: () => boolean | void) => {
      if (fired.current) return
      fired.current = true
      setLeaving(true)
      timer.current = window.setTimeout(() => {
        timer.current = null
        if (fn() === false) {
          // Didn't go through: revert the exit. fired must reset too, or another save click would be treated as a duplicate submission
          fired.current = false
          setLeaving(false)
        }
      }, exitMs)
    },
    [exitMs],
  )

  const close = useCallback(() => leaveThen(onClose), [leaveThen, onClose])

  // When the parent removes the dialog itself, don't let the timer touch state again
  useEffect(
    () => () => {
      if (timer.current !== null) window.clearTimeout(timer.current)
    },
    [],
  )

  return { leaving, close, leaveThen }
}
