/**
 * All global group chats rendered alongside the agent roster (side card list, narrow top bar,
 * collapsed rail). Every goal's group chat and every independent group is listed here, so the
 * list itself does not depend on the active learning goal. Renaming is intentionally absent:
 * group names can only be changed through the group settings drawer.
 */
import { useState, type MouseEvent } from 'react'
import { t } from '../../../i18n'
import ConfirmDialog from '../../ConfirmDialog'
import { GroupAvatarStack, type GroupAvatarAgent } from './GroupAvatarStack'
import { GoalGlyph, GroupChatGlyph } from './GroupChatGlyphs'
import { GroupContextMenu } from './GroupContextMenu'
import type { RosterGroupChat } from './rosterGroupTypes'

export function RosterGroupEntries({
  variant,
  groups,
  agents,
  onOpenGroup,
  onOpenGroupSettings,
  onDeleteGroup,
}: {
  variant: 'side' | 'top' | 'collapsed'
  groups: readonly RosterGroupChat[]
  agents: readonly GroupAvatarAgent[]
  onOpenGroup: (groupId: string) => void
  /** Clicking a group avatar opens the chat and its settings drawer */
  onOpenGroupSettings?: (groupId: string) => void
  /** Confirmed delete of one group chat (goal-bound groups also remove their goal) */
  onDeleteGroup?: (groupId: string) => void
}) {
  const [menu, setMenu] = useState<{ groupId: string; groupName: string; x: number; y: number } | null>(null)
  const [deleteTarget, setDeleteTarget] = useState<RosterGroupChat | null>(null)

  if (!groups.length) return null

  const openMenu = (event: MouseEvent, group: RosterGroupChat) => {
    event.preventDefault()
    event.stopPropagation()
    setMenu({ groupId: group.id, groupName: group.name, x: event.clientX, y: event.clientY })
  }

  const overlays = (
    <>
      <GroupContextMenu
        menu={menu}
        onOpenSettings={onOpenGroupSettings ?? onOpenGroup}
        onDelete={
          onDeleteGroup
            ? (groupId) => {
                const target = groups.find((group) => group.id === groupId)
                if (target) setDeleteTarget(target)
              }
            : undefined
        }
        onClose={() => setMenu(null)}
      />
      {deleteTarget ? (
        <ConfirmDialog
          z="z-[90]"
          title={deleteTarget.goalId ? t('Delete group chat and goal') : t('Delete group chat')}
          message={
            deleteTarget.goalId
              ? t(
                  'Delete "{0}" and its bound learning goal?\nThis permanently removes the group chat, the learning goal and its contents.',
                  deleteTarget.name,
                )
              : t('Delete "{0}"?\nMessages and group settings will be removed permanently.', deleteTarget.name)
          }
          confirmLabel={t('Delete')}
          onConfirm={() => {
            onDeleteGroup?.(deleteTarget.id)
            setDeleteTarget(null)
          }}
          onCancel={() => setDeleteTarget(null)}
        />
      ) : null}
    </>
  )

  if (variant === 'top') {
    return (
      <>
        {groups.map((group) => (
          <button
            key={group.id}
            type="button"
            data-agent-group-top="true"
            data-group-id={group.id}
            aria-pressed={group.active}
            title={group.name}
            onClick={() => onOpenGroup(group.id)}
            onContextMenu={(e) => openMenu(e, group)}
            className={
              'flex h-7 shrink-0 items-center gap-1.5 rounded-lg border px-2 text-[11.5px] transition ' +
              (group.active
                ? 'border-line-strong bg-card text-ink-strong shadow-xs'
                : 'border-transparent text-ink-soft hover:bg-line/45 hover:text-ink')
            }
          >
            <GroupAvatarStack agents={agents} size={22} avatar={group.avatar} />
            <span data-group-chat-glyph className="flex shrink-0">
              <GroupChatGlyph size={14} />
            </span>
            {group.goalId ? (
              <span data-group-goal-glyph title={t('Goal group chat')} className="flex shrink-0">
                <GoalGlyph size={12} />
              </span>
            ) : null}
            <span className="max-w-[160px] truncate font-medium">{group.name}</span>
          </button>
        ))}
        {overlays}
      </>
    )
  }

  if (variant === 'collapsed') {
    return (
      <>
        {groups.map((group) => (
          <button
            key={group.id}
            type="button"
            data-agent-group-collapsed="true"
            data-group-id={group.id}
            aria-pressed={group.active}
            title={group.name}
            onClick={() => onOpenGroup(group.id)}
            onContextMenu={(e) => openMenu(e, group)}
            className={
              'flex h-10 w-10 items-center justify-center rounded-full border transition ' +
              (group.active
                ? 'border-line-strong bg-card text-ink-strong shadow-xs'
                : 'border-transparent text-ink-soft hover:bg-line/45 hover:text-ink')
            }
          >
            <GroupAvatarStack agents={agents} size={30} avatar={group.avatar} />
          </button>
        ))}
        {overlays}
      </>
    )
  }

  return (
    <>
      {groups.map((group) => (
        <div
          key={group.id}
          data-agent-group="true"
          data-group-id={group.id}
          aria-current={group.active ? 'true' : undefined}
          role="button"
          tabIndex={0}
          onClick={() => onOpenGroup(group.id)}
          onContextMenu={(e) => openMenu(e, group)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault()
              onOpenGroup(group.id)
            }
          }}
          className={
            'group flex w-full shrink-0 cursor-pointer items-center gap-2.5 rounded-2xl border px-2 py-1.5 text-left transition ' +
            (group.active
              ? 'border-line-strong/85 bg-card text-ink-strong shadow-xs'
              : 'border-transparent text-ink-soft hover:border-line/60 hover:bg-card/55 hover:text-ink')
          }
        >
          {(() => {
            const visibleAgents = group.memberIds
              ? agents.filter((agent) => group.memberIds!.includes(agent.id))
              : agents
            return (
              <button
                type="button"
                data-group-avatar={group.id}
                aria-label={t('Group settings')}
                title={t('Group settings')}
                onClick={(e) => {
                  e.stopPropagation()
                  ;(onOpenGroupSettings ?? onOpenGroup)(group.id)
                }}
                className="shrink-0 rounded-2xl transition hover:ring-2 hover:ring-seal/25 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-seal/35"
              >
                <GroupAvatarStack agents={visibleAgents} size={60} avatar={group.avatar} />
              </button>
            )
          })()}
          <div className="min-w-0 flex-1">
            <div className="flex min-w-0 items-center gap-1">
              <span data-group-chat-glyph className="flex shrink-0 text-ink-strong">
                <GroupChatGlyph size={15} />
              </span>
              {group.goalId ? (
                <span data-group-goal-glyph title={t('Goal group chat')} className="flex shrink-0 text-ink-strong">
                  <GoalGlyph size={13} />
                </span>
              ) : null}
              <span
                title={group.name}
                className="min-w-0 flex-1 truncate text-left text-[13px] font-semibold text-ink-strong"
              >
                {group.name}
              </span>
            </div>
            {group.preview ? (
              <div className="mt-0.5 truncate text-[11px] text-ink-faint">{group.preview}</div>
            ) : null}
          </div>
        </div>
      ))}
      {overlays}
    </>
  )
}
