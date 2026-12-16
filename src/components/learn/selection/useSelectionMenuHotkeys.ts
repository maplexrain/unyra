/**
 * Number-key shortcuts for a selection menu: pressing 1..n activates the button with the
 * matching data-hotkey. Shared by document/markdown/PDF menus and iframe surfaces so both
 * the app window and an iframe document (where focus sits after selecting in the frame)
 * route the same keys through one handler.
 */
import { useEffect, type RefObject } from 'react'

export function useSelectionMenuHotkeys(
  menuRef: RefObject<HTMLDivElement | null>,
  active: boolean,
  eventDoc?: Document | null,
): void {
  useEffect(() => {
    if (!active) return
    const onKey = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) return
      const el = e.target as HTMLElement | null
      if (el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.isContentEditable)) return
      const n = Number(e.key)
      if (!Number.isInteger(n) || n < 1) return
      const btn = menuRef.current?.querySelector<HTMLButtonElement>(
        '[data-hotkey="' + n + '"], [data-hotkey-alt="' + n + '"]',
      )
      if (!btn || btn.disabled) return
      e.preventDefault()
      btn.click()
    }
    const wins = new Set<Window>([window])
    const frameWin = eventDoc?.defaultView
    if (frameWin) wins.add(frameWin)
    for (const w of wins) w.addEventListener('keydown', onKey)
    return () => {
      for (const w of wins) w.removeEventListener('keydown', onKey)
    }
  }, [menuRef, active, eventDoc])
}