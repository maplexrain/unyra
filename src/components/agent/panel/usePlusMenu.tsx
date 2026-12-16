/**
 * State machine for the '+' menu: open / exit, close on outside click and Esc.
 *
 * The menu has one item left — 'file' — old entries like conversation history, compress and
 * super-mentor settings were removed; images still go through paste / drag, not listed in the
 * menu separately.
 */

import { useEffect, useRef } from 'react'

export interface PlusMenuArgs {
  menuOpen: boolean
  menuMounted: boolean
  menuClosing: boolean
  setMenuOpen: (next: boolean) => void
  /** The '+' button itself (clicking it is not 'outside click') */
  buttonMount: (el: HTMLButtonElement | null) => void
  /** The popped-up block itself: same as above */
  panelMount: (el: HTMLDivElement | null) => void
}

export interface PlusMenuApi {
  /** Logical open state (the '+' aria-expanded and highlight both read this) */
  menuOpen: boolean
  /** Whether to render: after collapse the exit animation plays first, and only afterward does usePresence set false */
  menuMounted: boolean
  /** Exit animation playing (pointer events cut then) */
  menuClosing: boolean
  buttonMount: (el: HTMLButtonElement | null) => void
  panelMount: (el: HTMLDivElement | null) => void
  /** Open / close: close goes through usePresence (exit animation then unmount) */
  toggle: () => void
  /** Highlight class on the '+' button */
  plusButtonClass: string
}

export function usePlusMenu({
  menuOpen,
  menuMounted,
  menuClosing,
  setMenuOpen,
  buttonMount,
  panelMount,
}: PlusMenuArgs): PlusMenuApi {
  const btnEl = useRef<HTMLButtonElement | null>(null)
  const panelEl = useRef<HTMLDivElement | null>(null)

  /**
   * Outside click / Esc both close the '+' menu. The criterion is the **whole menu component**
   * (the button + popped-up block), not the button alone — on a menu item, mousedown reaches the
   * document first; the menu cannot be unmounted on the spot, otherwise the following click would
   * land on a node that no longer exists.
   */
  useEffect(() => {
    if (!menuOpen) return
    const onDown = (e: MouseEvent) => {
      const target = e.target as Node
      if (btnEl.current?.contains(target) || panelEl.current?.contains(target)) return
      setMenuOpen(false)
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMenuOpen(false)
    }
    document.addEventListener('mousedown', onDown)
    window.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('mousedown', onDown)
      window.removeEventListener('keydown', onKey)
    }
  }, [menuOpen, setMenuOpen])

  return {
    menuOpen,
    menuMounted,
    menuClosing,
    buttonMount: (el) => {
      btnEl.current = el
      buttonMount(el)
    },
    panelMount: (el) => {
      panelEl.current = el
      panelMount(el)
    },
    toggle: () => setMenuOpen(!menuOpen),
    plusButtonClass: 'flex h-8 w-8 shrink-0 items-center justify-center rounded-lg transition ' +
      (menuOpen ? 'bg-line/60 text-ink' : 'text-ink-soft hover:bg-line/60 hover:text-ink'),
  }
}
