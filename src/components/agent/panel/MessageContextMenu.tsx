/**
 * Right-click menu for a message bubble: a portal menu that follows the cursor and flips back
 * inside the viewport when it would overflow.
 *
 * Why a portal: the message list lives in a scroll container; if the menu stayed in the bubble
 * subtree it would be clipped by overflow. Mounted on body it can sit against the pointer and
 * is unaffected by any ancestor transform / mask.
 *
 * It owns only 'which items exist and who was clicked'; copy and comment are decided by the
 * caller (the message layer knows the message, the menu does not).
 */
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { t } from '../../../i18n'

export interface MessageMenuItem {
  key: string
  label: string
  icon: ReactNode
  /** Destructive action: drawn in the danger tone */
  danger?: boolean
  onSelect: () => void
}

/** Gap kept between the menu and the viewport edge */
const EDGE = 8

export function MessageContextMenu({
  x,
  y,
  items,
  onClose,
}: {
  x: number
  y: number
  items: MessageMenuItem[]
  onClose: () => void
}) {
  const ref = useRef<HTMLDivElement | null>(null)
  const [pos, setPos] = useState({ left: x, top: y })

  // Measure the actual size then clamp back into the viewport: if there is no room on the right / bottom, flip the other way; changed in a layout effect,
  // done before paint after commit, so it does not flash then jump.
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    const w = el.offsetWidth
    const h = el.offsetHeight
    const maxLeft = Math.max(EDGE, window.innerWidth - w - EDGE)
    const maxTop = Math.max(EDGE, window.innerHeight - h - EDGE)
    setPos({ left: Math.min(Math.max(EDGE, x), maxLeft), top: Math.min(Math.max(EDGE, y), maxTop) })
  }, [x, y, items.length])

  useEffect(() => {
    const onPointerDown = (e: PointerEvent) => {
      if (ref.current?.contains(e.target as Node)) return
      onClose()
    }
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
    }
    // Closed in the capture phase: once the list scrolls or the window resizes, the menu has left its anchor — close it right away
    document.addEventListener('pointerdown', onPointerDown, true)
    document.addEventListener('keydown', onKeyDown, true)
    window.addEventListener('scroll', onClose, true)
    window.addEventListener('resize', onClose)
    window.addEventListener('blur', onClose)
    return () => {
      document.removeEventListener('pointerdown', onPointerDown, true)
      document.removeEventListener('keydown', onKeyDown, true)
      window.removeEventListener('scroll', onClose, true)
      window.removeEventListener('resize', onClose)
      window.removeEventListener('blur', onClose)
    }
  }, [onClose])

  return createPortal(
    <div
      ref={ref}
      role="menu"
      aria-label={t('Message actions')}
      style={{ left: pos.left, top: pos.top }}
      className="moji-bloom-up-in fixed z-[80] min-w-[128px] overflow-hidden rounded-xl border border-line-strong bg-card/95 p-1 shadow-[0_16px_48px_rgba(0,0,0,0.22)] backdrop-blur-xl"
    >
      {items.map((item) => (
        <button
          key={item.key}
          type="button"
          role="menuitem"
          onClick={(e) => {
            e.stopPropagation()
            item.onSelect()
            onClose()
          }}
          className={
            'flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-[12px] transition-colors ' +
            (item.danger
              ? 'text-danger hover:bg-danger/10 hover:text-danger'
              : 'text-ink-soft hover:bg-seal/10 hover:text-ink')
          }
        >
          <span
            className={
              'flex h-4 w-4 shrink-0 items-center justify-center ' +
              (item.danger ? 'text-danger/80' : 'text-ink-faint')
            }
          >
            {item.icon}
          </span>
          <span className="truncate">{item.label}</span>
        </button>
      ))}
    </div>,
    document.body,
  )
}
