/**
 * Identity block of the group chat header: card-style multi-agent avatars + editable group name.
 * The right edge holds the working-status stack (only while agents are running) and the group
 * settings trigger; idle member avatars are no longer crowded into the header.
 */
import { useState } from 'react'
import { Pencil } from 'lucide-react'
import { t } from '../../../i18n'
import { GroupAvatarStack } from '../../learn/agent-team/GroupAvatarStack'
import { GroupSettingsGlyph } from '../../learn/agent-team/GroupChatGlyphs'
import type { GroupChatAgent } from './GroupChatPanel'
import { WorkingAgentStack } from './WorkingAgentStack'

export function GroupChatTitle({
  agents,
  groupName,
  onRenameGroup,
  workingAgents,
  onOpenSettings,
}: {
  agents: GroupChatAgent[]
  groupName?: string
  onRenameGroup?: (name: string) => void
  workingAgents: GroupChatAgent[]
  onOpenSettings?: () => void
}) {
  const [renaming, setRenaming] = useState(false)
  const [draft, setDraft] = useState('')
  const displayName = groupName?.trim() || t('Group')

  const start = () => {
    if (!onRenameGroup) return
    setDraft(groupName?.trim() || '')
    setRenaming(true)
  }
  const commit = (name: string) => {
    onRenameGroup?.(name)
    setRenaming(false)
  }

  return (
    <>
      <GroupAvatarStack agents={agents} size={36} />
      <div className="min-w-0 flex-1">
        <div className="flex min-w-0 items-center gap-1">
          {renaming ? (
            <input
              autoFocus
              value={draft}
              maxLength={40}
              aria-label={t('Group chat name')}
              onChange={(e) => setDraft(e.target.value)}
              onFocus={(e) => e.currentTarget.select()}
              onBlur={() => commit(draft)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault()
                  commit(draft)
                } else if (e.key === 'Escape') {
                  e.preventDefault()
                  commit(groupName?.trim() || '')
                }
              }}
              className="pointer-events-auto min-w-0 flex-1 rounded-md border border-seal/40 bg-card px-1.5 py-0.5 text-[14px] font-semibold text-ink outline-none"
            />
          ) : (
            <button
              type="button"
              onClick={start}
              onDoubleClick={start}
              title={onRenameGroup ? t('Click to rename group chat') : undefined}
              className="pointer-events-auto min-w-0 truncate text-left text-[14px] font-semibold text-ink"
            >
              {displayName}
            </button>
          )}
          {onRenameGroup && !renaming ? (
            <button
              type="button"
              aria-label={t('Rename group chat')}
              title={t('Rename group chat')}
              onClick={start}
              className="pointer-events-auto flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-ink-faint transition hover:bg-line/40 hover:text-ink"
            >
              <Pencil size={12} />
            </button>
          ) : null}
        </div>
      </div>
      {workingAgents.length ? <WorkingAgentStack agents={workingAgents} /> : null}
      <button
        type="button"
        data-group-settings-button
        onClick={onOpenSettings}
        aria-label={t('Group settings')}
        title={t('Group settings')}
        className="pointer-events-auto flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-ink-soft transition hover:bg-line/40 hover:text-ink active:scale-95"
      >
        <GroupSettingsGlyph size={17} />
      </button>
    </>
  )
}
