/**
 * Context menu for a group chat row in the agent roster:
 * - Open group settings (opens the chat and pops its settings drawer)
 * - Delete group chat (the caller asks for confirmation before deleting)
 */
import { useRef } from 'react'
import { createPortal } from 'react-dom'
import { Settings2, Trash2 } from 'lucide-react'
import { useClampToViewport, useDismissOn } from '../../../lib/useDismiss'
import { t } from '../../../i18n'

const ROW =
  'flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-[12px] text-ink transition hover:bg-line/50 disabled:cursor-not-allowed disabled:opacity-40 select-none cursor-pointer disabled:hover:bg-transparent'
const ICON = 'flex h-3.5 w-3.5 shrink-0 items-center justify-center'

export interface GroupContextMenuState {
  groupId: string
  groupName: string
  x: number
  y: number
}

export function GroupContextMenu({
  menu,
  onOpenSettings,
  onDelete,
  onClose,
}: {
  menu: GroupContextMenuState | null
  onOpenSettings?: (groupId: string) => void
  onDelete?: (groupId: string) => void
  onClose: () => void
}) {
  const ref = useRef<HTMLDivElement | null>(null)
  useDismissOn({ onClose })
  useClampToViewport(ref, menu)

  if (!menu) return null

  const settings = onOpenSettings
  const remove = onDelete

  return createPortal(
    <div
      ref={ref}
      role="menu"
      data-group-context-menu
      onMouseDown={(e) => e.stopPropagation()}
      onContextMenu={(e) => {
        e.preventDefault()
        e.stopPropagation()
      }}
      className="moji-in-soft fixed z-[9999] min-w-[170px] max-w-[220px] rounded-xl border border-line-strong bg-card p-1 shadow-[0_12px_36px_rgba(31,27,23,0.22)]"
    >
      {settings ? (
        <button
          type="button"
          role="menuitem"
          onClick={() => {
            settings(menu.groupId)
            onClose()
          }}
          className={ROW}
        >
          <span className={ICON}>
            <Settings2 size={13} className="text-ink-soft" />
          </span>
          <span className="flex-1">{t('Open group settings')}</span>
        </button>
      ) : null}
      {settings && remove ? <span aria-hidden="true" className="my-1 block h-px bg-line/60" /> : null}
      {remove ? (
        <button
          type="button"
          role="menuitem"
          onClick={() => {
            remove(menu.groupId)
            onClose()
          }}
          className={ROW + ' text-warn hover:bg-warn/10 hover:text-warn'}
        >
          <span className={ICON}>
            <Trash2 size={13} className="text-warn" />
          </span>
          <span className="flex-1">{t('Delete group chat')}</span>
        </button>
      ) : null}
    </div>,
    document.body,
  )
}
