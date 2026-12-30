/**
 * The '+' at the bottom-left of the composer and the menu it pops up.
 *
 * First level: File, Conversations (submenu), Compact. The Conversations submenu lists the
 * current agent's private-chat conversations (including ones also used by a group) and a
 * "New" entry. Images go through paste / drag, not listed in the menu separately.
 *
 * The panel mounts through a portal on document.body (same scheme as ModelPicker / StrategyPicker):
 * the composer column sits inside a `.chat-composer-clip` (overflow: hidden) wrapper, so an
 * absolutely-positioned panel anchored to the button would be clipped by that ancestor. Portaled
 * to body it is positioned `fixed` against the button rect, unaffected by any ancestor
 * overflow / transform / mask.
 */

import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Archive, Check, ChevronRight, MessageSquarePlus, MessagesSquare, Paperclip, Plus } from 'lucide-react'
import { t } from '../../../i18n'
import type { SessionMenu } from './sessionMenuTypes'

/** Gap kept between the menu and the viewport edge */
const EDGE = 8
/** Main panel width, kept in sync with the old w-[220px] class */
const PANEL_W = 220
/** Submenu width */
const SUB_W = 272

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
  sessionMenu,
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
  /** 'Conversations': private chat session switcher submenu */
  sessionMenu?: SessionMenu
  /** Agent answering / work running: the compress entry is greyed out */
  compactDisabled?: boolean
  /** Compacting: label changes to 'Compressing…' */
  compacting?: boolean
}) {
  const btnRef = useRef<HTMLButtonElement | null>(null)
  /** Panel box in viewport coordinates, measured once it mounts (fixed positioning against the button) */
  const [pos, setPos] = useState({ left: EDGE, bottom: EDGE })
  const [submenu, setSubmenu] = useState<'conversations' | null>(null)

  useEffect(() => {
    if (!menuOpen) setSubmenu(null)
  }, [menuOpen])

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

  const submenuLeft =
    typeof window !== 'undefined' &&
    pos.left + PANEL_W + SUB_W + 6 <= window.innerWidth - EDGE
      ? pos.left + PANEL_W + 6
      : Math.max(EDGE, pos.left - SUB_W - 6)

  return (
    <>
      {menuMounted &&
        createPortal(
          // Zero-size wrapper carries the panel mount ref: outside-click detection checks containment,
          // so both the main panel and its submenu count as "inside the menu".
          <div
            ref={panelMount}
            onMouseDown={(e) => e.stopPropagation()}
            style={{ position: 'fixed', left: 0, bottom: 0, width: 0, height: 0, zIndex: 90 }}
          >
            {submenu === 'conversations' && sessionMenu && (
              <div
                role="menu"
                aria-label={t('Conversations')}
                style={{ position: 'fixed', left: submenuLeft, bottom: pos.bottom, width: SUB_W, zIndex: 91 }}
                className="overflow-hidden rounded-2xl border border-line-strong bg-card/95 shadow-[0_16px_48px_rgba(0,0,0,0.18)] backdrop-blur-xl moji-bloom-up-in"
              >
                <div className="flex items-center justify-between border-b border-line bg-paper-deep/75 px-3 py-2 text-[11.5px]">
                  <span className="font-semibold text-ink-strong">{t('Conversations')}</span>
                  <button
                    type="button"
                    role="menuitem"
                    title={t('New')}
                    onClick={() => {
                      toggle()
                      sessionMenu.onNew()
                    }}
                    className="flex items-center gap-1 rounded-lg px-1.5 py-0.5 text-[10.5px] text-seal transition hover:bg-line/50"
                  >
                    <MessageSquarePlus size={12} />
                    <span>{t('New')}</span>
                  </button>
                </div>
                <div className="max-h-[300px] space-y-0.5 overflow-y-auto p-1.5">
                  {sessionMenu.conversations.length === 0 && (
                    <div className="px-2.5 py-2 text-[11px] text-ink-faint">{t('No conversations yet')}</div>
                  )}
                  {sessionMenu.conversations.map((conv) => {
                    const active = conv.id === sessionMenu.activeId
                    return (
                      <button
                        key={conv.id}
                        type="button"
                        role="menuitemradio"
                        aria-checked={active}
                        title={conv.label}
                        onClick={() => {
                          toggle()
                          sessionMenu.onSelect(conv.id)
                        }}
                        className={
                          'flex w-full items-center gap-2 rounded-xl px-2.5 py-1.5 text-left transition hover:bg-line/50 ' +
                          (active ? 'bg-seal/10' : '')
                        }
                      >
                        <span
                          className={
                            'min-w-0 flex-1 truncate text-[12px] ' +
                            (active ? 'font-medium text-ink-strong' : 'text-ink-soft')
                          }
                        >
                          {conv.label}
                        </span>
                        {active && <Check size={13} className="shrink-0 text-seal" />}
                      </button>
                    )
                  })}
                </div>
              </div>
            )}

            <div
              role="menu"
              style={{ position: 'fixed', left: pos.left, bottom: pos.bottom, width: PANEL_W }}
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
                {sessionMenu && (
                  <button
                    type="button"
                    role="menuitem"
                    aria-haspopup="menu"
                    aria-expanded={submenu === 'conversations'}
                    title={t('Conversations')}
                    onMouseEnter={() => setSubmenu('conversations')}
                    onClick={() => setSubmenu((prev) => (prev === 'conversations' ? null : 'conversations'))}
                    className={
                      'group flex w-full items-center gap-2.5 rounded-xl px-2.5 py-1.5 text-left transition hover:bg-line/50 ' +
                      (submenu === 'conversations' ? 'bg-line/40' : '')
                    }
                  >
                    <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-sky-500/15 text-sky-700 dark:text-sky-300">
                      <MessagesSquare size={14} />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[12.5px] font-medium text-ink-strong">{t('Conversations')}</span>
                      <span className="block truncate text-[10.5px] text-ink-faint">{t('Switch private chat session')}</span>
                    </span>
                    <ChevronRight size={13} className="shrink-0 text-ink-faint" />
                  </button>
                )}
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
