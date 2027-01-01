/**
 * Identity block of the group chat header: card-style multi-agent avatars + read-only group name.
 * Renaming and settings live in the group settings drawer, opened from the floating side toolbar
 * outside the message list; working status stays on the right.
 */
import { t } from '../../../i18n'
import { GroupAvatarStack } from '../../learn/agent-team/GroupAvatarStack'
import type { GroupChatAgent } from './GroupChatPanel'
import type { GroupChatInfo } from './GroupSettingsDrawer'
import { WorkingAgentStack } from './WorkingAgentStack'

export function GroupChatTitle({
  agents,
  groupName,
  workingAgents,
  groupInfo,
}: {
  agents: GroupChatAgent[]
  groupName?: string
  workingAgents: GroupChatAgent[]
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
      </div>
      {workingAgents.length ? <WorkingAgentStack agents={workingAgents} /> : null}
    </>
  )
}
