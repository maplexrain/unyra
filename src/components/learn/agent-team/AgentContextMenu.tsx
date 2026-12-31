/**
 * Agent card context menu (AgentContextMenu).
 *
 * Actions:
 * 1. Pin / unpin (all voices treated equally; nothing is pinned by default)
 * 2. Join group → hover submenu listing existing agent groups (built-in Agents + custom groups)
 * 3. Open settings
 * 4. Delete external agent (shown only for external agents; the upper layer confirms the delete once more)
 */

import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Check, ChevronRight, FolderPlus, Pin, PinOff, Settings2, Trash2 } from 'lucide-react'
import { useClampToViewport, useDismissOn } from '../../../lib/useDismiss'
import { t } from '../../../i18n'
import type { AgentTeamMode } from './conversationList'
import { DEFAULT_AGENT_GROUP_ID } from './agentGrouping'

const ROW =
  'flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-[12px] text-ink transition hover:bg-line/50 disabled:cursor-not-allowed disabled:opacity-40 select-none cursor-pointer disabled:hover:bg-transparent'
const ICON = 'flex h-3.5 w-3.5 shrink-0 items-center justify-center'
const SUBMENU_W = 184

export interface AgentGroupChoice {
  id: string
  label: string
}

export interface AgentContextMenuProps {
  menu: { agentId: AgentTeamMode; x: number; y: number } | null
  isPinned: boolean
  isLocked: boolean
  onTogglePin: (agentId: AgentTeamMode) => void
  /** Existing groups an agent can join (built-in Agents + user-created groups). */
  groups?: readonly AgentGroupChoice[]
  /** Current custom group id; DEFAULT_AGENT_GROUP_ID or absent means the built-in Agents section. */
  currentGroupId?: string
  onAssignGroup?: (agentId: AgentTeamMode, groupId: string) => void
  onOpenSettings?: (agentId: AgentTeamMode) => void
  /** External agents only: delete entry (the real second confirmation is handled by the outer dialog) */
  canDelete?: boolean
  onDelete?: (agentId: AgentTeamMode) => void
  onClose: () => void
}

export function AgentContextMenu({
  menu,
  isPinned,
  isLocked,
  onTogglePin,
  groups,
  currentGroupId,
  onAssignGroup,
  onOpenSettings,
  canDelete = false,
  onDelete,
  onClose,
}: AgentContextMenuProps) {
  const ref = useRef<HTMLDivElement | null>(null)
  const [submenu, setSubmenu] = useState<{ left: number; top: number } | null>(null)
  useDismissOn({ onClose })
  useClampToViewport(ref, menu)

  useEffect(() => {
    setSubmenu(null)
  }, [menu])

  if (!menu) return null

  const showGroups = Boolean(onAssignGroup && groups && groups.length > 0)

  const openGroupSubmenu = (el: HTMLElement) => {
    if (!showGroups) return
    const row = el.getBoundingClientRect()
    const main = ref.current?.getBoundingClientRect()
    const right = main?.right ?? menu.x + 180
    const left = right + SUBMENU_W + 8 <= window.innerWidth ? right + 4 : Math.max(8, (main?.left ?? menu.x) - SUBMENU_W - 4)
    const estimatedHeight = Math.min(groups!.length, 8) * 31 + 16
    const top = Math.max(8, Math.min(row.top || menu.y, window.innerHeight - estimatedHeight))
    setSubmenu({ left, top })
  }

  return createPortal(
    <div
      ref={ref}
      role="menu"
      data-agent-context-menu
      onMouseDown={(e) => e.stopPropagation()}
      onContextMenu={(e) => {
        e.preventDefault()
        e.stopPropagation()
      }}
      className="moji-in-soft fixed z-[9999] min-w-[170px] max-w-[220px] rounded-xl border border-line-strong bg-card p-1 shadow-[0_12px_36px_rgba(31,27,23,0.22)]"
    >
      {/* Pin / unpin */}
      {isLocked ? (
        <button
          type="button"
          role="menuitem"
          disabled
          title={t('Pinned')}
          className={ROW}
        >
          <span className={ICON}>
            <Pin size={13} className="text-ink-faint" />
          </span>
          <span className="flex-1">{t('Pinned')}</span>
        </button>
      ) : isPinned ? (
        <button
          type="button"
          role="menuitem"
          onClick={() => {
            onTogglePin(menu.agentId)
            onClose()
          }}
          className={ROW}
        >
          <span className={ICON}>
            <PinOff size={13} className="text-ink-soft" />
          </span>
          <span className="flex-1">{t('Unpin')}</span>
        </button>
      ) : (
        <button
          type="button"
          role="menuitem"
          onClick={() => {
            onTogglePin(menu.agentId)
            onClose()
          }}
          className={ROW}
        >
          <span className={ICON}>
            <Pin size={13} className="text-seal" />
          </span>
          <span className="flex-1">{t('Pin')}</span>
        </button>
      )}

      {/* Join group: hovering reveals the existing-group submenu */}
      {showGroups && (
        <>
          <span aria-hidden="true" className="my-1 block h-px bg-line/60" />
          <button
            type="button"
            role="menuitem"
            aria-haspopup="menu"
            aria-expanded={submenu !== null}
            data-agent-context-join-group
            onMouseEnter={(e) => openGroupSubmenu(e.currentTarget)}
            onMouseOver={(e) => openGroupSubmenu(e.currentTarget)}
            onFocus={(e) => openGroupSubmenu(e.currentTarget)}
            onClick={(e) => openGroupSubmenu(e.currentTarget)}
            className={ROW + (submenu ? ' bg-line/40' : '')}
          >
            <span className={ICON}>
              <FolderPlus size={13} className="text-ink-soft" />
            </span>
            <span className="flex-1">{t('Join group')}</span>
            <ChevronRight size={13} className="shrink-0 text-ink-faint" />
          </button>
        </>
      )}

      {/* Open settings */}
      {onOpenSettings && (
        <>
          <span aria-hidden="true" className="my-1 block h-px bg-line/60" />
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              onOpenSettings(menu.agentId)
              onClose()
            }}
            className={ROW}
          >
            <span className={ICON}>
              <Settings2 size={13} className="text-ink-soft" />
            </span>
            <span className="flex-1">{t('Open settings')}</span>
          </button>
        </>
      )}
      {/* Delete external agent: shown only in the external agent's menu */}
      {canDelete && onDelete && (
        <>
          <span aria-hidden="true" className="my-1 block h-px bg-line/60" />
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              onDelete(menu.agentId)
              onClose()
            }}
            className={ROW + ' text-warn hover:bg-warn/10 hover:text-warn'}
          >
            <span className={ICON}>
              <Trash2 size={13} className="text-warn" />
            </span>
            <span className="flex-1">{t('Delete external agent')}</span>
          </button>
        </>
      )}

      {submenu && showGroups && (
        <div
          role="menu"
          aria-label={t('Join group')}
          data-agent-group-assign-submenu
          onMouseDown={(e) => e.stopPropagation()}
          onContextMenu={(e) => {
            e.preventDefault()
            e.stopPropagation()
          }}
          style={{
            position: 'fixed',
            left: submenu.left,
            top: submenu.top,
            width: SUBMENU_W,
            zIndex: 10000,
          }}
          className="moji-in-soft rounded-xl border border-line-strong bg-card p-1 shadow-[0_12px_36px_rgba(31,27,23,0.22)]"
        >
          {groups!.map((group) => {
            const active = group.id === (currentGroupId ?? DEFAULT_AGENT_GROUP_ID)
            return (
              <button
                key={group.id}
                type="button"
                role="menuitemradio"
                aria-checked={active}
                data-agent-group-choice={group.id}
                onClick={() => {
                  onAssignGroup?.(menu.agentId, group.id)
                  onClose()
                }}
                className={ROW + (active ? ' bg-seal/10' : '')}
              >
                <span className="min-w-0 flex-1 truncate">{group.label}</span>
                {active ? <Check size={13} className="shrink-0 text-seal" /> : null}
              </button>
            )
          })}
        </div>
      )}
    </div>,
    document.body,
  )
}
