/**
 * Two small things for popover shells: **when to dismiss** and **where to dock**.
 *
 * The tab context menu (TabMenu in components/learn/TabBar) and the explorer context menu
 * (RowMenu in components/learn/explorer) copied these two sections verbatim twice — including
 * the 8px inset on clamping and the dependency convention. The cost of two copies is not the
 * volume, but **fixing one and forgetting the other**: 'dismiss when the view moves' and 'the
 * menu must not be clipped by the viewport' are shared rules of these two menus, and keeping
 * only half is harder to spot than keeping neither.
 *
 * Defaults match the existing two copies exactly: all four signals on. scroll is attached in
 * the **capture** phase because a menu may open inside any scroll container — whoever scrolls
 * does not matter; the view moved, so dismiss.
 */

import { useEffect, useLayoutEffect, type RefObject } from 'react'

/** Toggles for dismiss signals. All four on by default — the original two copies dismissed on all four. */
export interface DismissOptions {
  /** Dismiss. Re-attaches listeners when the reference changes (same dependency convention as the original two). */
  onClose: () => void
  /** Click outside (document mousedown) */
  mousedown?: boolean
  /** Scroll (window capture phase) */
  scroll?: boolean
  /** Window resize */
  resize?: boolean
  /** Esc (window keydown) */
  escape?: boolean
}

/**
 * Dismiss on outside click / scroll / resize / Esc: a menu is a popover 'pointing at this thing
 * right now'; once the view moves, it no longer points at the original thing.
 *
 * Dismiss on **mousedown**, not click: context menus open via contextmenu, and a mousedown
 * always precedes contextmenu. So 'right-click elsewhere' = close the old one first, then open
 * the new one from that row's contextmenu — no 'new menu just attached and closed by itself'.
 */
export function useDismissOn({
  onClose,
  mousedown = true,
  scroll = true,
  resize = true,
  escape = true,
}: DismissOptions): void {
  useEffect(() => {
    const close = () => onClose()
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
    }
    if (mousedown) document.addEventListener('mousedown', close)
    if (scroll) window.addEventListener('scroll', close, true)
    if (resize) window.addEventListener('resize', close)
    if (escape) window.addEventListener('keydown', onKey)
    return () => {
      if (mousedown) document.removeEventListener('mousedown', close)
      if (scroll) window.removeEventListener('scroll', close, true)
      if (resize) window.removeEventListener('resize', close)
      if (escape) window.removeEventListener('keydown', onKey)
    }
  }, [onClose, mousedown, scroll, resize, escape])
}

/**
 * Clamp the popover to the viewport: first clamp by '8px inset from the right/bottom edges',
 * then hold the top-left so it does not cross 8px. Both steps matter — clamp only the right
 * and a narrow window pushes the menu off-screen; clamp only the left and the edge half is
 * invisible.
 *
 * useLayoutEffect rather than useEffect: the position must be settled **before** the browser
 * paints, otherwise the menu flashes one frame under the pointer then jumps to its clamped
 * spot.
 *
 * When menu is null, do not position (the caller usually has not rendered the menu body yet).
 * Deps follow the menu object identity: a new coordinate from the caller means a new object,
 * matching the original two copies' convention.
 */
export function useClampToViewport(
  ref: RefObject<HTMLElement | null>,
  menu: { x: number; y: number } | null,
): void {
  useLayoutEffect(() => {
    const el = ref.current
    if (!el || !menu) return
    const left = Math.min(menu.x, window.innerWidth - el.offsetWidth - 8)
    const top = Math.min(menu.y, window.innerHeight - el.offsetHeight - 8)
    el.style.left = Math.max(8, left) + 'px'
    el.style.top = Math.max(8, top) + 'px'
  }, [ref, menu])
}
