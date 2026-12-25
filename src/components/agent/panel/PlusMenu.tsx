/**
 * The '+' at the bottom-left of the composer and the single-level menu it pops up.
 *
 * This component only draws it; open / exit and close-on-outside-click / Esc live in
 * usePlusMenu.ts. Two menu items: file, compress context. Images go through paste / drag; other
 * old entries were cleaned up.
 *
 * The panel mounts through a portal on document.body (same scheme as ModelPicker / StrategyPicker):
 * the composer column sits inside a `.chat-composer-clip` (overflow: hidden) wrapper, so an
 * absolutely-positioned panel anchored to the button would be clipped by that ancestor. Portaled
 * to body it is positioned `fixed` against the button rect, unaffected by any ancestor
 * overflow / transform / mask.
 */

import { useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Archive, Paperclip, Plus } from 'lucide-react'
import { t } from '../../../i18n'

/** Gap kept between the menu and the viewport edge */
const EDGE = 8
/** Panel width, kept in sync with the old w-[220px] class */
const PANEL_W = 220

export function PlusMenu({
  menuMounted,
  menuClosing,
  menuOpen,
  panelMount,
  buttonMount,
  toggle,
  plusButtonClass,
  onAttach,
  onCompact,
  compactDisabled = false,
  compacting = false,
}: {
  /** Whether to render: after collapse the exit animation plays first, and only afterward does usePresence set false */
  menuMounted: boolean
  /** Exit animation playing (pointer events cut then) */
  menuClosing: boolean
  /** Logical open state (the '+' aria-expanded and highlight both read this) */
  menuOpen: boolean
  panelMount: (el: HTMLDivElement | null) => void
  buttonMount: (el: HTMLButtonElement | null) => void
  /** The '+': closes if open, opens if closed */
  toggle: () => void
  /** Highlight class on the '+' button */
  plusButtonClass: string
  /** File entry: pick attachment via the system dialog (provided by useComposer) */
  onAttach: () => void
  /** 'Compress': turn the current conversation into a task-state snapshot (available only when the agent is idle) */
  onCompact: () => void
  /** Agent answering / work running: the compress entry is greyed out */
  compactDisabled?: boolean
  /** Compacting: label changes to 'Compressing…' */
  compacting?: boolean
}) {
  const btnRef = useRef<HTMLButtonElement | null>(null)
  /** Panel box in viewport coordinates, measured once it mounts (fixed positioning against the button) */
  const [pos, setPos] = useState({ left: EDGE, bottom: EDGE })

  // Measure the trigger rect before paint: hang the panel above the button, clamped inside the
  // viewport, so it does not flash then jump after commit.
  useLayoutEffect(() => {
    if (!menuMounted) return
    const el = btnRef.current
    if (!el) return
    const rect = el.getBoundingClientRect()
    const maxLeft = Math.max(EDGE, window.innerWidth - PANEL_W - EDGE)
    setPos({
      left: Math.min(Math.max(EDGE, rect.left), maxLeft),
      // Panel bottom sits a gap above the button top (the old mb-2)
      bottom: Math.max(EDGE, window.innerHeight - rect.top + EDGE),
    })
  }, [menuMounted])

  return (
    <>
      {menuMounted &&
        createPortal(
          <div
            ref={panelMount}
            role="menu"
            // Stop the panel's own mousedown from reaching the document outside-click listener in usePlusMenu
            onMouseDown={(e) => e.stopPropagation()}
            style={{ position: 'fixed', left: pos.left, bottom: pos.bottom, zIndex: 90, width: PANEL_W }}
            className={
              'overflow-hidden rounded-2xl border border-line-strong bg-card/95 backdrop-blur-xl shadow-[0_16px_48px_rgba(0,0,0,0.18)] ' +
              // Cut pointer events on collapse: avoid clicking a menu item that is disappearing
              (menuClosing ? 'moji-bloom-up-out pointer-events-none' : 'moji-bloom-up-in')
            }
          >
            <div className="flex items-center justify-between border-b border-line bg-paper-deep/75 px-3 py-2 text-[11.5px]">
              <span className="font-semibold text-ink-strong">{t('More options')}</span>
              <span className="flex items-center gap-1 text-[10px] text-ink-faint">
                <kbd className="rounded bg-line/60 px-1 py-0.5 font-mono text-[9.5px]">Esc</kbd>
                <span>{t('Collapse')}</span>
              </span>
            </div>
            <div className="p-1.5">
              <button
                type="button"
                role="menuitem"
                title={t('Send files to the tutor (or just drag them in)')}
                onClick={() => {
                  // Close the menu before opening the system dialog: the dialog is a native modal, the menu should not sit on top of it
                  toggle()
                  onAttach()
                }}
                className="group flex w-full items-center gap-2.5 rounded-xl px-2.5 py-1.5 text-left transition hover:bg-line/50"
              >
                <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-emerald-500/15 text-emerald-700 dark:text-emerald-300">
                  <Paperclip size={14} />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[12.5px] font-medium text-ink-strong">{t('File')}</span>
                  <span className="block truncate text-[10.5px] text-ink-faint">{t('Send files to the tutor (or just drag them in)')}</span>
                </span>
              </button>
              <button
                type="button"
                role="menuitem"
                title={
                  compactDisabled
                    ? t('Compact once the current task and works are idle')
                    : t('Compact earlier conversation into a task-state snapshot')
                }
                disabled={compactDisabled || compacting}
                onClick={() => {
                  toggle()
                  onCompact()
                }}
                className="group flex w-full items-center gap-2.5 rounded-xl px-2.5 py-1.5 text-left transition hover:bg-line/50 disabled:cursor-not-allowed disabled:opacity-45 disabled:hover:bg-transparent"
              >
                <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-amber-500/15 text-amber-700 dark:text-amber-300">
                  <Archive size={14} />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[12.5px] font-medium text-ink-strong">
                    {compacting ? t('Compacting…') : t('Compact')}
                  </span>
                  <span className="block truncate text-[10.5px] text-ink-faint">
                    {compactDisabled ? t('Compact once the current task and works are idle') : t('Fold the earlier conversation into a task-state snapshot')}
                  </span>
                </span>
              </button>
            </div>
          </div>,
          document.body,
        )}

      {/*
        The '+' at the bottom-left: clicking pops a menu **above** the composer (fixed, portaled to body).
      */}
      <button
        type="button"
        ref={(el) => {
          btnRef.current = el
          buttonMount(el)
        }}
        title={t('More')}
        aria-haspopup="menu"
        aria-expanded={menuOpen}
        onClick={toggle}
        className={plusButtonClass}
      >
        <Plus size={16} />
      </button>
    </>
  )
}
