/**
 * The three app entries split out of the tab list: settings / agents / glossary.
 *
 * They are **app-level pages**, not document tabs: they do not scroll with document
 * tabs, are not swept up by right-click 'close all', cannot be dragged around, and
 * **do not change landing point with the tab bar** — in secondary-bar mode the whole
 * tab bar moves into the secondary bar, while these three stay put in the top bar (user
 * 2026-12-02: 'do not follow the tab bar'). Switching among them is a carousel push,
 * see workspace/AppPageStage.
 *
 * But the appearance must be **identical** to tabs (the second half of the same
 * convention): same `moji-tab` class, same full-bar height, same icon + title, same
 * `bg-card` lift when active, same 2px bottom border drawn when active (tabs get it
 * from the bar-wide shared glider; here there is only one static entry, so it draws
 * its own — see workspace.css's .moji-app-entry). A thin line follows, same as the one
 * between 'pinned tabs / normal tabs', marking 'these two pages are not the same kind
 * as the documents behind'.
 *
 * Placement: GroupBody computes and portals them into the top bar's middle tab slot,
 * ahead of the tab strip (bar head). Both top-bar and secondary-bar modes draw only
 * this copy: the bar in secondary mode holds document tabs only.
 */
import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Bot, Library, Settings2, Users } from 'lucide-react'
import { t } from '../../../i18n'
import type { AgentUnreadEntry, AgentUnreadSummary } from '../../agent/panel/agentUnread'
import type { TabRef } from '../../../learn/types'
import { AgentAvatarGlyph } from '../agent-team/AgentAvatarGlyph'

const TIP_WIDTH = 268
const TIP_GAP = 2
const TIP_CLOSE_DELAY = 220

export type AppPageKind = 'settings' | 'agentTeam' | 'knowledge'

/** Which app entry the currently active tab lands on (secondary-bar mode still reads the global active) */
export function appPageKindOfTab(ref: TabRef | null | undefined): AppPageKind | null {
  if (ref?.kind === 'settings') return 'settings'
  if (ref?.kind === 'agentTeam') return 'agentTeam'
  if (ref?.kind === 'knowledge') return 'knowledge'
  return null
}

export interface AppPageEntriesProps {
  /** Which page is shown; null = neither is shown. In secondary-bar mode the global active is still the agents page, lit as usual */
  active: AppPageKind | null
  onOpenSettings: () => void
  onOpenAgentTeam: () => void
  onOpenKnowledge?: () => void
  /** Whether a thin divider separate from document tabs still follows: in secondary-bar mode the top bar holds only these two, with nothing behind to separate */
  divider?: boolean
  /**
   * Whether there is an open goal: the agents page is 'chatting against some goal'; with
   * no goal it is meaningless, so this entry is not drawn (the settings page is
   * goal-independent and stays).
   */
  hasGoal?: boolean
  /** Global unread summary: handed here for display only when 'not on the agents page' */
  unread?: AgentUnreadSummary
  /** Whether unread should show now: not on the agents page and there actually is unread */
  showUnread?: boolean
  /** Click a person in unread: jump to the agents page and open its matching conversation / group message */
  onOpenUnread?: (entry: AgentUnreadEntry) => void
}

/** Same appearance as tabs in TabStrip: full bar height, icon + title, lifted background when active */
function entryClass(on: boolean): string {
  return (
    'moji-tab moji-app-entry moji-press relative flex h-full shrink-0 cursor-pointer items-center gap-1.5 px-1.5 text-[12px] select-none ' +
    (on ? 'z-10 bg-card font-medium text-ink-strong' : 'text-ink-soft hover:bg-line/50 hover:text-ink')
  )
}

/** Knowledge base is a new tab, keeps the regular left/right padding; settings and agents are narrowed as required */
function knowledgeEntryClass(on: boolean): string {
  return (
    'moji-tab moji-app-entry moji-press relative flex h-full shrink-0 cursor-pointer items-center gap-1.5 px-2.5 text-[12px] select-none ' +
    (on ? 'z-10 bg-card font-medium text-ink-strong' : 'text-ink-soft hover:bg-line/50 hover:text-ink')
  )
}

export function AppPageEntries({
  active,
  onOpenSettings,
  onOpenAgentTeam,
  onOpenKnowledge,
  divider = true,
  hasGoal = true,
  unread,
  showUnread = false,
  onOpenUnread,
}: AppPageEntriesProps) {
  const unreadTotal = unread?.total ?? 0
  const unreadEntries = unread?.entries ?? []
  const badgeText = unreadTotal > 99 ? '99+' : String(unreadTotal)
  const [tipAt, setTipAt] = useState<{ left: number; top: number } | null>(null)
  const closeTimer = useRef<number | null>(null)
  const canShowTip = showUnread && unreadTotal > 0

  const cancelClose = (): void => {
    if (closeTimer.current !== null) {
      window.clearTimeout(closeTimer.current)
      closeTimer.current = null
    }
  }

  const closeSoon = (): void => {
    cancelClose()
    closeTimer.current = window.setTimeout(() => {
      closeTimer.current = null
      setTipAt(null)
    }, TIP_CLOSE_DELAY)
  }

  useEffect(
    () => () => {
      if (closeTimer.current !== null) window.clearTimeout(closeTimer.current)
    },
    [],
  )

  const openTip = (node: HTMLElement): void => {
    if (!canShowTip) return
    cancelClose()
    const rect = node.getBoundingClientRect()
    setTipAt({
      left: Math.max(8, Math.min(rect.left, window.innerWidth - TIP_WIDTH - 8)),
      top: rect.bottom + TIP_GAP,
    })
  }
  return (
    <>
      <div className="flex h-full shrink-0 items-stretch gap-[3px] pl-2">
        <button
          type="button"
          role="tab"
          aria-selected={active === 'settings'}
          title={t('Settings')}
          onClick={onOpenSettings}
          className={entryClass(active === 'settings')}
        >
          <span className="shrink-0"><Settings2 size={14} className="shrink-0" /></span>
          <span className="truncate">{t('Settings')}</span>
        </button>
        {hasGoal && (
          <button
            type="button"
            role="tab"
            aria-selected={active === 'agentTeam'}
            title={
              canShowTip
                ? t('Agents · {0} unread', unreadTotal)
                : t('Agents')
            }
            onClick={onOpenAgentTeam}
            onMouseEnter={(event) => openTip(event.currentTarget)}
            onMouseLeave={closeSoon}
            className={entryClass(active === 'agentTeam')}
          >
            <span className="relative shrink-0">
              <Bot size={14} className="shrink-0" />
              {canShowTip && (
                <span
                  aria-hidden
                  className="pointer-events-none absolute -right-2.5 -top-2 flex min-w-[14px] items-center justify-center rounded-full bg-red-500 px-1 text-[9px] font-semibold leading-[14px] text-white shadow-[0_0_0_2px_var(--color-card)] animate-pulse"
                >
                  {badgeText}
                </span>
              )}
            </span>
            <span className="truncate">{t('Agents')}</span>
          </button>
        )}
        {hasGoal && onOpenKnowledge && (
          <button
            type="button"
            role="tab"
            aria-selected={active === 'knowledge'}
            title={t('Explanation')}
            onClick={onOpenKnowledge}
            className={knowledgeEntryClass(active === 'knowledge')}
          >
            <span className="shrink-0"><Library size={14} className="shrink-0" /></span>
            <span className="truncate">{t('Explanation')}</span>
          </button>
        )}

        {canShowTip &&
          tipAt &&
          createPortal(
            <div
              role="tooltip"
              data-agent-unread-tip=""
              style={{ left: tipAt.left, top: tipAt.top }}
              onMouseEnter={cancelClose}
              onMouseLeave={closeSoon}
              className="no-drag fixed z-[120] w-[268px] overflow-hidden rounded-md border border-line-strong/80 bg-card/98 text-left shadow-[0_10px_28px_rgba(31,27,23,0.22)] backdrop-blur"
            >
              <div className="flex items-center gap-2 border-b border-line/60 px-3 py-2">
                <span className="flex h-6 w-6 items-center justify-center rounded-full bg-seal/12 text-seal-deep">
                  <Users size={12} />
                </span>
                <div className="min-w-0">
                  <div className="text-[11.5px] font-semibold text-ink-strong">
                    {t('{0} unread messages', unreadTotal)}
                  </div>
                  <div className="text-[10px] text-ink-faint">{t('An agent is looking for you')}</div>
                </div>
                <span className="ml-auto h-2 w-2 shrink-0 rounded-full bg-red-500 animate-pulse" />
              </div>
              <div className="max-h-[220px] overflow-y-auto p-1">
                {unreadEntries.slice(0, 8).map((entry) => (
                  <button
                    key={entry.key}
                    type="button"
                    onClick={() => {
                      setTipAt(null)
                      if (onOpenUnread) onOpenUnread(entry)
                      else onOpenAgentTeam()
                    }}
                    className="flex h-8 w-full cursor-pointer items-center gap-2 rounded px-2 text-left text-[11px] text-ink-soft transition-colors hover:bg-line/45 hover:text-ink-strong"
                  >
                    <span className="flex h-6 w-6 shrink-0 items-center justify-center overflow-hidden rounded-full bg-line/40">
                      <AgentAvatarGlyph
                        avatarId={entry.avatarId}
                        fallback={Bot}
                        size={13}
                        imgSize={24}
                        imgClassName="h-6 w-6 rounded-full"
                      />
                    </span>
                    <span className="min-w-0 flex-1 truncate">{entry.name || t('Agents')}</span>
                    <span className="shrink-0 rounded-full bg-red-500/10 px-1.5 text-[10px] font-medium text-red-500">
                      {t('{0}', entry.count)}
                    </span>
                  </button>
                ))}
                {unreadEntries.length > 8 && (
                  <div className="px-2 py-1.5 text-[10px] text-ink-faint">
                    {t('{0} more senders', unreadEntries.length - 8)}
                  </div>
                )}
              </div>
            </div>,
            document.body,
          )}
      </div>
      {/* Thin divider between the app page and document tabs: same style as the pinned / normal tab divider */}
      {divider && (
        <div className="flex shrink-0 items-center px-0.5 self-stretch">
          <span aria-hidden="true" className="h-4 w-px bg-line-strong/60" />
        </div>
      )}
    </>
  )
}
