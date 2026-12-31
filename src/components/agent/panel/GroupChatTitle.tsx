/**
 * Identity block of the group chat header: card-style multi-agent avatars + read-only group name.
 * Renaming lives only in the group settings drawer. The title's goal shortcuts (resources /
 * topology) sit directly after the name; working status + the settings trigger stay on the right.
 */
import { t } from '../../../i18n'
import { GroupAvatarStack } from '../../learn/agent-team/GroupAvatarStack'
import { GroupSettingsGlyph } from '../../learn/agent-team/GroupChatGlyphs'
import type { GroupChatAgent } from './GroupChatPanel'
import type { GroupChatInfo } from './GroupSettingsDrawer'
import { GroupChatGoalActions } from './GroupChatGoalActions'
import { WorkingAgentStack } from './WorkingAgentStack'

export function GroupChatTitle({
  agents,
  groupName,
  workingAgents,
  onOpenSettings,
  groupInfo,
}: {
  agents: GroupChatAgent[]
  groupName?: string
  workingAgents: GroupChatAgent[]
  onOpenSettings?: () => void
  groupInfo?: GroupChatInfo
}) {
  const displayName = groupName?.trim() || t('Group')
  const avatarAgents = groupInfo?.memberIds
    ? agents.filter((agent) => groupInfo.memberIds!.includes(agent.id))
    : agents

  return (
    <>
      <GroupAvatarStack agents={avatarAgents} size={36} avatar={groupInfo?.avatar} />
      <div className="flex min-w-0 flex-1 items-center gap-1.5">
        <span
          data-group-title-name
          title={displayName}
          className="min-w-0 truncate text-left text-[14px] font-semibold text-ink"
        >
          {displayName}
        </span>
        {groupInfo?.goalId ? (
          <GroupChatGoalActions
            onToggleExplorer={groupInfo.onToggleExplorer}
            onOpenTopology={
              groupInfo.onOpenTopology ? () => groupInfo.onOpenTopology?.(groupInfo.goalId!) : undefined
            }
          />
        ) : null}
      </div>
      {workingAgents.length ? <WorkingAgentStack agents={workingAgents} /> : null}
      <button
        type="button"
        data-group-settings-button
        onClick={onOpenSettings}
        aria-label={t('Group settings')}
        title={t('Group settings')}
        className="pointer-events-auto flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-line/45 text-ink-soft transition hover:bg-line/70 hover:text-ink active:scale-95"
      >
        <GroupSettingsGlyph size={22} />
      </button>
    </>
  )
}
