/**
 * Session switcher at the top-left of the private chat, left of the Chat / Thinking tabs.
 * The menu lists conversation contexts only: group chats (goal-bound and independent) plus
 * this agent's private chats. It never lists single messages.
 */
import { useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Check, ChevronDown, MessageSquarePlus, MessagesSquare, MessageSquare, Trash2 } from 'lucide-react'
import { t } from '../../../i18n'
import { useDismissOn } from '../../../lib/useDismiss'
import type { SessionMenu } from './sessionMenuTypes'

const PANEL_W = 264
const EDGE = 8

export function SessionSwitcher({ menu }: { menu: SessionMenu }) {
  const [open, setOpen] = useState(false)
  const [pos, setPos] = useState({ left: EDGE, top: EDGE })
  const buttonRef = useRef<HTMLButtonElement | null>(null)
  const panelRef = useRef<HTMLDivElement | null>(null)

  useDismissOn({ onClose: () => setOpen(false) })
  useLayoutEffect(() => {
    if (!open) return
    const rect = buttonRef.current?.getBoundingClientRect()
    if (!rect) return
    const maxLeft = Math.max(EDGE, window.innerWidth - PANEL_W - EDGE)
    setPos({
      left: Math.min(Math.max(EDGE, rect.left), maxLeft),
      top: Math.min(rect.bottom + 4, Math.max(EDGE, window.innerHeight - 280)),
    })
  }, [open])

  const activePrivate = menu.conversations.find((conv) => conv.id === menu.activeId)
  const activeGroup = menu.groupChats?.find((group) => group.id === menu.activeGroupId)
  const activeLabel = activeGroup?.label || activePrivate?.label || t('Current conversation')
  const groupChats = menu.groupChats ?? []

  return (
    <>
      <button
        ref={buttonRef}
        type="button"
        data-session-switcher-trigger
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={t('Switch session')}
        title={activeLabel}
        onMouseDown={(e) => e.stopPropagation()}
        onClick={() => setOpen((prev) => !prev)}
        className="flex h-7 min-w-0 max-w-[180px] shrink items-center gap-1.5 rounded-lg border border-line/70 bg-card/65 px-2 text-[11.5px] text-ink-soft transition hover:border-line-strong hover:bg-card hover:text-ink-strong"
      >
        {activeGroup ? (
          <MessagesSquare size={12} className="shrink-0 text-ink-faint" />
        ) : (
          <MessageSquare size={12} className="shrink-0 text-ink-faint" />
        )}
        <span data-session-switcher-label className="min-w-0 truncate font-medium">
          {activeLabel}
        </span>
        <ChevronDown size={12} className="shrink-0 text-ink-faint" />
      </button>

      {open
        ? createPortal(
            <div
              ref={panelRef}
              role="menu"
              aria-label={t('Conversations')}
              data-session-switcher-menu
              onMouseDown={(e) => e.stopPropagation()}
              style={{ position: 'fixed', left: pos.left, top: pos.top, width: PANEL_W, zIndex: 95 }}
              className="moji-bloom-up-in overflow-hidden rounded-2xl border border-line-strong bg-card/95 shadow-[0_16px_48px_rgba(0,0,0,0.18)] backdrop-blur-xl"
            >
              <div className="flex items-center justify-between border-b border-line bg-paper-deep/75 px-3 py-2 text-[11.5px]">
                <span className="font-semibold text-ink-strong">{t('Conversations')}</span>
                <button
                  type="button"
                  role="menuitem"
                  title={t('New')}
                  onClick={() => {
                    setOpen(false)
                    menu.onNew()
                  }}
                  className="flex items-center gap-1 rounded-lg px-1.5 py-0.5 text-[10.5px] text-seal transition hover:bg-line/50"
                >
                  <MessageSquarePlus size={12} />
                  <span>{t('New')}</span>
                </button>
              </div>

              <div className="max-h-[340px] space-y-1 overflow-y-auto p-1.5">
                {groupChats.length > 0 && (
                  <div data-session-group-section>
                    <div className="px-2 pb-1 pt-1 text-[10px] font-semibold tracking-wide text-ink-faint">
                      {t('Group chats')}
                    </div>
                    {groupChats.map((group) => {
                      const active = group.id === menu.activeGroupId
                      return (
                        <button
                          key={group.id}
                          type="button"
                          role="menuitemradio"
                          aria-checked={active}
                          data-session-group-option={group.id}
                          title={group.label}
                          onClick={() => {
                            setOpen(false)
                            menu.onSelectGroup?.(group.id)
                          }}
                          className={
                            'flex w-full items-center gap-2 rounded-xl px-2.5 py-1.5 text-left transition hover:bg-line/50 ' +
                            (active ? 'bg-seal/10' : '')
                          }
                        >
                          <MessagesSquare size={13} className="shrink-0 text-ink-faint" />
                          <span
                            className={
                              'min-w-0 flex-1 truncate text-[12px] ' +
                              (active ? 'font-medium text-ink-strong' : 'text-ink-soft')
                            }
                          >
                            {group.label}
                          </span>
                          {active && <Check size={13} className="shrink-0 text-seal" />}
                        </button>
                      )
                    })}
                  </div>
                )}

                <div data-session-private-section>
                  <div className="px-2 pb-1 pt-1 text-[10px] font-semibold tracking-wide text-ink-faint">
                    {t('Private chat')}
                  </div>
                  {menu.conversations.length === 0 && (
                    <div className="px-2.5 py-2 text-[11px] text-ink-faint">{t('No conversations yet')}</div>
                  )}
                  {menu.conversations.map((conv) => {
                    const active = conv.id === menu.activeId
                    const deletable = conv.deletable !== false
                    return (
                      <div
                        key={conv.id}
                        data-session-private-row={conv.id}
                        className={
                          'group flex w-full items-center gap-0.5 rounded-xl transition hover:bg-line/50 ' +
                          (active ? 'bg-seal/10' : '')
                        }
                      >
                        <button
                          type="button"
                          role="menuitemradio"
                          aria-checked={active}
                          data-session-option={conv.id}
                          title={conv.label}
                          onClick={() => {
                            setOpen(false)
                            menu.onSelect(conv.id)
                          }}
                          className="flex min-w-0 flex-1 items-center gap-2 rounded-xl px-2.5 py-1.5 text-left"
                        >
                          <MessageSquare size={13} className="shrink-0 text-ink-faint" />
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
                        {menu.onDeleteConversation && (
                          <button
                            type="button"
                            data-session-delete={conv.id}
                            disabled={!deletable}
                            aria-disabled={!deletable}
                            aria-label={t('Delete private chat')}
                            title={deletable ? t('Delete private chat') : t('Empty private chats cannot be deleted')}
                            onClick={(e) => {
                              e.stopPropagation()
                              if (!deletable) return
                              menu.onDeleteConversation?.(conv.id)
                            }}
                            className={
                              'mr-1 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg transition ' +
                              (deletable
                                ? 'text-ink-faint opacity-70 hover:bg-rose-500/10 hover:text-rose-600 group-hover:opacity-100'
                                : 'cursor-not-allowed text-ink-faint/35 opacity-40')
                            }
                          >
                            <Trash2 size={12} />
                          </button>
                        )}
                      </div>
                    )
                  })}
                </div>
              </div>
            </div>,
            document.body,
          )
        : null}
    </>
  )
}
