/**
 * Message list / locate entry: the button at the bottom of the composer opens the message
 * list tip overlay.
 *
 * Clicking any message in the list jumps to that message and highlights it with a flash;
 * the overlay highlights the current reading position, closes on outside click / Esc, and
 * auto-scrolls to the current reading item.
 */

import { useEffect, useRef, useState } from 'react'
import { List } from 'lucide-react'
import type { MsgAnchor } from './types'
import { t } from '../../../i18n'

export function MsgRail({
  anchors,
  railActive,
  onJump,
}: {
  anchors: MsgAnchor[]
  /** Which one is currently being read (the highlighted one) */
  railActive: string | null
  onJump: (id: string) => void
  /** Backward-compatible with the old signature (optional) */
  railHover?: string | null
  setRailHover?: (next: string | null | ((prev: string | null) => string | null)) => void
  hoverAnchor?: MsgAnchor | null
}) {
  const [open, setOpen] = useState(false)
  const wrapRef = useRef<HTMLDivElement | null>(null)
  const activeItemRef = useRef<HTMLButtonElement | null>(null)

  // Close automatically on outside click and Esc.
  useEffect(() => {
    if (!open) return
    const onMouseDown = (e: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) {
        setOpen(false)
      }
    }
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setOpen(false)
      }
    }
    document.addEventListener('mousedown', onMouseDown)
    window.addEventListener('keydown', onKeyDown)
    return () => {
      document.removeEventListener('mousedown', onMouseDown)
      window.removeEventListener('keydown', onKeyDown)
    }
  }, [open])

  // On open, auto-scroll the current reading item into view.
  useEffect(() => {
    if (open && activeItemRef.current) {
      activeItemRef.current.scrollIntoView({ block: 'nearest' })
    }
  }, [open])

  if (!anchors.length) return null

  return (
    <div ref={wrapRef} className="relative">
      <button
        type="button"
        aria-label={t('Message list')}
        aria-expanded={open}
        title={t('Message list ({0} total)', String(anchors.length))}
        onClick={() => setOpen((v) => !v)}
        className={
          'flex h-8 w-8 shrink-0 items-center justify-center rounded-lg transition ' +
          (open ? 'bg-line/60 text-ink' : 'text-ink-soft hover:bg-line/60 hover:text-ink')
        }
      >
        <List size={16} />
      </button>

      {open && (
        <div className="moji-bloom-up-in absolute bottom-full left-0 z-30 mb-2 w-72 overflow-hidden rounded-xl border border-line-strong bg-card/95 shadow-[0_16px_48px_rgba(0,0,0,0.18)] backdrop-blur-xl">
          <div className="flex items-center justify-between border-b border-line/60 bg-paper-deep/40 px-3 py-2 text-[11.5px] font-medium text-ink-soft">
            <div className="flex items-center gap-1.5">
              <List size={13} className="text-seal" />
              <span>{t('Message list')}</span>
            </div>
            <span className="text-[10.5px] tabular-nums text-ink-faint">
              {t('{0} messages', String(anchors.length))}
            </span>
          </div>

          <div className="moji-scroll-thin max-h-72 space-y-0.5 overflow-y-auto p-1.5">
            {anchors.map((a, idx) => {
              const isActive = a.id === railActive
              return (
                <button
                  key={a.id}
                  ref={isActive ? activeItemRef : undefined}
                  type="button"
                  title={a.text}
                  onClick={() => {
                    onJump(a.id)
                    setOpen(false)
                  }}
                  className={
                    'group flex w-full items-start gap-2 rounded-lg px-2.5 py-1.5 text-left transition ' +
                    (isActive
                      ? 'bg-seal/10 font-medium text-seal-deep'
                      : 'text-ink-soft hover:bg-line/50 hover:text-ink')
                  }
                >
                  <span
                    className={
                      'mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded text-[10px] tabular-nums ' +
                      (isActive
                        ? 'bg-seal font-semibold text-paper'
                        : 'bg-line/60 text-ink-faint group-hover:bg-line-strong/60 group-hover:text-ink')
                    }
                  >
                    {idx + 1}
                  </span>
                  <span className="min-w-0 flex-1 text-[12px] leading-snug line-clamp-2 break-words">
                    {a.text}
                  </span>
                </button>
              )
            })}
          </div>
        </div>
      )}
    </div>
  )
}
