/**
 * The layer that registers shortcuts inside components.
 *
 * It lives in its own file: lib/shortcuts must be importable by the Node probe (it has no React
 * dependency), while the thin React wrapper is only needed here.
 */

import { useEffect, useRef } from 'react'
import { subscribeShortcut, type ShortcutHandlers } from './shortcuts'

/**
 * Use this in components. `handlers` is a fresh object each render, so hold it in a ref and
 * subscribe once — otherwise the key listener would be re-attached on every render, and a
 * press-and-hold voice session could be interrupted midway.
 *
 * When `enabled` is false, do not register at all: pressing should do nothing then (see the
 * voice input toggle).
 */
export function useShortcut(
  id: string,
  h: ShortcutHandlers & { enabled?: boolean },
): void {
  const ref = useRef(h)
  const enabled = h.enabled !== false
  useEffect(() => {
    ref.current = h
  })
  useEffect(() => {
    if (!enabled) return
    return subscribeShortcut(id, {
      down: (e) => ref.current.down?.(e),
      up: (e) => ref.current.up?.(e),
      when: (e) => ref.current.when?.(e) !== false,
    })
  }, [id, enabled])
}