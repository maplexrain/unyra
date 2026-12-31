/**
 * Agent group context menu (custom, user-created groups only): rename or delete the group.
 * Built-in sections (group chats / goals / agents) never open this menu.
 */
import { useRef } from 'react'
import { createPortal } from 'react-dom'
import { Pencil, Trash2 } from 'lucide-react'
import { useClampToViewport, useDismissOn } from '../../../lib/useDismiss'
import { t } from '../../../i18n'

const ROW =
  'flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-[12px] text-ink transition hover:bg-line/50 select-none cursor-pointer'
const ICON = 'flex h-3.5 w-3.5 shrink-0 items-center justify-center'

export interface AgentGroupMenuState {
  groupId: string
  name: string
  x: number
  y: number
}

export function AgentGroupContextMenu({
  menu,
  onRename,
  onDelete,
  onClose,
}: {
  menu: AgentGroupMenuState | null
  onRename: (groupId: string) => void
  onDelete: (groupId: string) => void
  onClose: () => void
}) {
  const ref = useRef<HTMLDivElement | null>(null)
  useDismissOn({ onClose })
  useClampToViewport(ref, menu)
  if (!menu) return null

  return createPortal(
    <div
      ref={ref}
      role="menu"
      data-agent-group-context-menu
      onMouseDown={(e) => e.stopPropagation()}
      onContextMenu={(e) => {
        e.preventDefault()
        e.stopPropagation()
      }}
      className="moji-in-soft fixed z-[9999] min-w-[160px] max-w-[220px] rounded-xl border border-line-strong bg-card p-1 shadow-[0_12px_36px_rgba(31,27,23,0.22)]"
    >
      <button
        type="button"
        role="menuitem"
        data-agent-group-menu-rename
        onClick={() => {
          onRename(menu.groupId)
          onClose()
        }}
        className={ROW}
      >
        <span className={ICON}>
          <Pencil size={13} className="text-ink-soft" />
        </span>
        <span className="min-w-0 flex-1 truncate">{t('Rename agent group')}</span>
      </button>
      <button
        type="button"
        role="menuitem"
        data-agent-group-menu-delete
        onClick={() => {
          onDelete(menu.groupId)
          onClose()
        }}
        className={ROW + ' text-warn hover:bg-warn/10 hover:text-warn'}
      >
        <span className={ICON}>
          <Trash2 size={13} className="text-warn" />
        </span>
        <span className="min-w-0 flex-1 truncate">{t('Delete group')}</span>
      </button>
    </div>,
    document.body,
  )
}
