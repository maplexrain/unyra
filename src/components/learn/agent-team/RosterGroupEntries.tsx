/**
 * All global group chats rendered alongside the agent roster (side card list, narrow top bar,
 * collapsed rail). Every goal's group chat and every independent group is listed here, so the
 * list itself does not depend on the active learning goal.
 */
import { useState } from 'react'
import { Pencil } from 'lucide-react'
import { t } from '../../../i18n'
import { GroupAvatarStack, type GroupAvatarAgent } from './GroupAvatarStack'
import { GroupChatGlyph } from './GroupChatGlyphs'
import type { RosterGroupChat } from './rosterGroupTypes'

export function RosterGroupEntries({
  variant,
  groups,
  agents,
  onOpenGroup,
  onRenameGroup,
}: {
  variant: 'side' | 'top' | 'collapsed'
  groups: readonly RosterGroupChat[]
  agents: readonly GroupAvatarAgent[]
  onOpenGroup: (groupId: string) => void
  onRenameGroup?: (groupId: string, name: string) => void
}) {
  const [renamingId, setRenamingId] = useState<string | null>(null)
  const [draft, setDraft] = useState('')

  if (!groups.length) return null

  const startRename = (group: RosterGroupChat) => {
    if (!onRenameGroup) return
    setDraft(group.name)
    setRenamingId(group.id)
  }
  const commitRename = (group: RosterGroupChat) => {
    onRenameGroup?.(group.id, draft)
    setRenamingId(null)
  }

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
            className={
              'flex h-7 shrink-0 items-center gap-1.5 rounded-lg border px-2 text-[11.5px] transition ' +
              (group.active
                ? 'border-line-strong bg-card text-ink-strong shadow-xs'
                : 'border-transparent text-ink-soft hover:bg-line/45 hover:text-ink')
            }
          >
            <GroupAvatarStack agents={agents} size={22} />
            <span data-group-chat-glyph className="flex shrink-0 text-seal/80">
              <GroupChatGlyph size={11} />
            </span>
            <span className="max-w-[160px] truncate font-medium">{group.name}</span>
          </button>
        ))}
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
            className={
              'flex h-10 w-10 items-center justify-center rounded-full border transition ' +
              (group.active
                ? 'border-line-strong bg-card text-ink-strong shadow-xs'
                : 'border-transparent text-ink-soft hover:bg-line/45 hover:text-ink')
            }
          >
            <GroupAvatarStack agents={agents} size={30} />
          </button>
        ))}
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
          <GroupAvatarStack agents={agents} size={60} />
          <div className="min-w-0 flex-1">
            <div className="flex min-w-0 items-center gap-1">
              <span data-group-chat-glyph className="flex shrink-0 text-seal/80">
                <GroupChatGlyph size={12} />
              </span>
              {renamingId === group.id ? (
                <input
                  autoFocus
                  value={draft}
                  maxLength={40}
                  aria-label={t('Group chat name')}
                  onClick={(e) => e.stopPropagation()}
                  onChange={(e) => setDraft(e.target.value)}
                  onFocus={(e) => e.currentTarget.select()}
                  onBlur={() => commitRename(group)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault()
                      commitRename(group)
                    } else if (e.key === 'Escape') {
                      e.preventDefault()
                      setRenamingId(null)
                    }
                  }}
                  className="min-w-0 flex-1 rounded-md border border-seal/40 bg-card px-1.5 py-0.5 text-[13px] font-semibold text-ink-strong outline-none"
                />
              ) : (
                <button
                  type="button"
                  onDoubleClick={(e) => {
                    e.preventDefault()
                    e.stopPropagation()
                    startRename(group)
                  }}
                  className="min-w-0 flex-1 truncate text-left text-[13px] font-semibold text-ink-strong"
                  title={t('Double-click to rename group chat')}
                >
                  {group.name}
                </button>
              )}
              {onRenameGroup && renamingId !== group.id ? (
                <button
                  type="button"
                  aria-label={t('Rename group chat')}
                  title={t('Rename group chat')}
                  onClick={(e) => {
                    e.stopPropagation()
                    startRename(group)
                  }}
                  className="flex h-5 w-5 shrink-0 items-center justify-center rounded text-ink-faint opacity-0 transition hover:bg-line/50 hover:text-ink group-hover:opacity-100"
                >
                  <Pencil size={11} />
                </button>
              ) : null}
            </div>
            {group.preview ? (
              <div className="mt-0.5 truncate text-[11px] text-ink-faint">{group.preview}</div>
            ) : null}
          </div>
        </div>
      ))}
    </>
  )
}
