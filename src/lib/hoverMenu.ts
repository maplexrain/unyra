import { useEffect, useRef, type RefObject } from 'react'
import { usePresence } from './presence'

/**
 * The shared 'hover-to-expand' timing for the top bar entries (user menu / check-in / focus
 * mode / effective reading) and the tutor persona / model picker.
 *
 * Why collected here: the six open/close timings were each copied separately — enter to
 * expand, leave with a short delay to dismiss, outside click or Esc to close, unmount after
 * the exit animation. Each copy missed one number when copied, but the 'why' explanation
 * lived in only one or two spots; collected into one implementation, the only differences
 * left are the timing parameters below.
 *
 * Durations are **not unified**, and should not be: the gap between button and panel varies,
 * as does panel size; 90/110 and 160/170 are per-call-site tradeoffs, so they are passed in
 * verbatim by the caller.
 */

/**
 * Hover popover options: every duration must match the corresponding animation duration in
 * index.css.
 *
 * The two original button behaviors (click to expand / focus to expand) also come from the
 * returned `wrapProps`, but whether to expose them is decided by `buttonOpens`: that is each
 * call site's own choice, not part of the timing.
 */
export interface HoverMenuOptions {
  /**
   * Hover must linger this long before expanding (omitted = expand **immediately**).
   *
   * Only call sites with the concern 'a panel should not flash when passing over' pass this
   * value.
   */
  openMs?: number
  /**
   * Dismiss this long after the pointer leaves: there is a pt-1 gap between button and panel;
   * dismissing immediately closes it mid-way (the pointer is in the gap, on neither button nor
   * panel).
   *
   * Omitting this value means the popover **does not open/close on hover** (the ModelPicker
   * button opens itself): then no pointer events are attached to the wrapper, only the outside
   * click / Esc set still applies.
   */
  closeMs?: number
  /** Exit animation duration: aligned with .moji-wipe-corner-out in index.css; unmount only after the animation finishes. */
  exitMs: number
  /** Whether to register 'outside click + Esc dismiss'. On by default; call sites that do not register handle closing themselves. */
  outsideClick?: boolean
  /**
   * Where the Esc listener attaches: window (default) or document.
   * The mousedown side always attaches to document — under both conventions, see
   * useCloseOnOutside.
   */
  listenOn?: 'window' | 'document'
  /**
   * Whether this hook also provides the button's 'click to expand / focus to expand' (default
   * no). Only call sites that originally had those two pass true — ReadingButton's button
   * never had them (click does nothing, expand relies on pointer passing over), and exposing
   * them adds two behaviors it does not have.
   */
  buttonOpens?: boolean
}

/** What's on the wrapper: `ref` and pointer events. The two button behaviors are **not here**; see `HoverButtonProps` below. */
interface HoverWrapProps {
  ref: RefObject<HTMLDivElement | null>
  /** Without closeMs these two are absent (that popover does not open/close on hover) */
  onMouseEnter?: () => void
  onMouseLeave?: () => void
}

/**
 * The two button behaviors: click to expand, focus to expand (only for call sites with
 * `buttonOpens`).
 *
 * **Why they must be on the button, not passed together with the wrapper**: the wrapper
 * holds the **panel** in addition to the button, and React events bubble — attached to the
 * wrapper, any click inside the panel (pick an item, press 'start') bubbles up and triggers
 * 'expand'. The three UserMenu menus do 'setOpen(false) first, then run the action', so it
 * becomes 'click an item → it closes itself → the same bubble chain opens it again'. On the
 * button it matches the pre-split behavior verbatim.
 *
 * The StrategyPicker button has its own `onClick={() => setOpen(!open)}` (toggle), which
 * stays in its JSX.
 */
interface HoverButtonProps {
  onClick?: () => void
  onFocus?: () => void
}

/**
 * Hand the hover-popover timing to this hook.
 *
 * - `open` / `setOpen`: logical open state (panel buttons, outside click, Esc all use it)
 * - `mounted`: whether to render
 * - `closing`: whether to use the enter or exit class (see .moji-wipe-corner-* in index.css)
 * - `wrapProps`: wrapper ref and pointer events; **do not split apart** — outside-click
 *   detection relies on the same ref
 * - `buttonProps`: the button's 'click to expand / focus to expand', **must be laid on the
 *   button** (reason in HoverButtonProps)
 * - `panelProps`: `panelProps.className` appended after the panel's own class list (includes
 *   detaching pointer events on exit)
 */
export function useHoverMenu(opts: HoverMenuOptions): {
  open: boolean
  setOpen: (next: boolean) => void
  mounted: boolean
  closing: boolean
  wrapProps: HoverWrapProps
  buttonProps: HoverButtonProps
  panelProps: { className: string }
} {
  const { openMs, closeMs, exitMs, outsideClick = true, listenOn = 'window', buttonOpens = false } = opts
  // The popover unmounts only after the exit animation, so open state goes through usePresence (shared with the dialog hook)
  const { open, setOpen, mounted, closing } = usePresence(false, exitMs)
  const wrapRef = useRef<HTMLDivElement | null>(null)
  /** Delayed-expand timer: cancel it when the pointer returns */
  const openTimer = useRef<number | null>(null)
  /** 'About to dismiss' timer: cancel it when the pointer comes back */
  const closeTimer = useRef<number | null>(null)

  /** Pointer enters / button focuses: cancel the pending dismiss, then expand immediately (or after openMs delay) */
  const openNow = () => {
    if (closeTimer.current !== null) {
      window.clearTimeout(closeTimer.current)
      closeTimer.current = null
    }
    if (openMs === undefined) {
      setOpen(true)
      return
    }
    // Already waiting to expand: restart the wait; two consecutive hovers must not each queue a timer
    if (openTimer.current !== null) window.clearTimeout(openTimer.current)
    openTimer.current = window.setTimeout(() => {
      openTimer.current = null
      setOpen(true)
    }, openMs)
  }

  /**
   * Pointer leaves: wait a moment before dismissing. The pause exists because the path from
   * button to panel crosses a pt-1 gap, and for that instant the pointer is on neither button
   * nor panel.
   */
  const closeSoon = () => {
    if (openTimer.current !== null) {
      window.clearTimeout(openTimer.current)
      openTimer.current = null
    }
    if (closeTimer.current !== null) window.clearTimeout(closeTimer.current)
    // Call sites without closeMs never reach this mouse-leave path (see note above); 0 here just closes the type
    closeTimer.current = window.setTimeout(() => {
      closeTimer.current = null
      setOpen(false)
    }, closeMs ?? 0)
  }

  // Clear unfinished timers on unmount: the user is gone, nobody watches the next expand/dismiss, and leaving them only causes 'update on unmounted component' warnings
  useEffect(
    () => () => {
      if (openTimer.current !== null) window.clearTimeout(openTimer.current)
      if (closeTimer.current !== null) window.clearTimeout(closeTimer.current)
    },
    [],
  )

  useCloseOnOutside({ ref: wrapRef, open: outsideClick && open, onClose: () => setOpen(false), listenOn })

  return {
    open,
    setOpen,
    mounted,
    closing,
    wrapProps: {
      ref: wrapRef,
      ...(closeMs === undefined ? null : { onMouseEnter: openNow, onMouseLeave: closeSoon }),
    },
    // Call sites with openMs only expose the focus one (their button handles 'click toggle' itself)
    buttonProps: !buttonOpens ? {} : openMs === undefined ? { onClick: openNow, onFocus: openNow } : { onFocus: openNow },
    // A panel closing should not still let its inner contents be clicked
    panelProps: { className: closing ? 'moji-wipe-corner-out pointer-events-none' : 'moji-wipe-corner-in' },
  }
}

/**
 * 'Outside click + Esc dismiss': while the panel is open, mousedown outside the ref, or
 * pressing Esc, calls onClose.
 *
 * Why mousedown not click: menus respond to press — pressing should react immediately;
 * waiting for click leaves the panel standing there in between, looking deaf.
 *
 * `open` is passed in by the caller (it may be written as `outsideClick && open`): popovers
 * that do not need outside-click close pass false; this hook never attaches a listener on
 * its own. `listenOn` affects only the Esc side: mousedown always attaches to document.
 */
export function useCloseOnOutside({
  ref,
  open,
  onClose,
  listenOn = 'window',
}: {
  /**
   * Only uses `ref.current.contains`: any element ref works (both `RefObject<T | null>` and
   * `RefObject<T>` fit this shape), so the element type is not hard-coded here.
   */
  ref: { readonly current: HTMLElement | null }
  open: boolean
  onClose: () => void
  listenOn?: 'window' | 'document'
}): void {
  useEffect(() => {
    if (!open) return
    const onDown = (e: MouseEvent) => {
      if (!ref.current?.contains(e.target as Node)) onClose()
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
    }
    document.addEventListener('mousedown', onDown)
    /*
     * The Esc side is written twice, not for clarity: the addEventListener overloads differ
     * between `document` and `window`; writing `const keys = a ? document : window` gives a
     * union type the overload cannot pick, treating onKey as EventListener (so (e: KeyboardEvent)
     * reports 'incompatible parameter').
     */
    if (listenOn === 'document') document.addEventListener('keydown', onKey)
    else window.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('mousedown', onDown)
      if (listenOn === 'document') document.removeEventListener('keydown', onKey)
      else window.removeEventListener('keydown', onKey)
    }
  }, [open, ref, onClose, listenOn])
}
