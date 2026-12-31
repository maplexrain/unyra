/**
 * Group-chat header host: normal title bar (with the settings trigger) and the comment-thread
 * header, plus the settings drawer. Lives outside GroupChatPanel so the panel stays under the
 * file-size limit while the drawer state stays close to its trigger.
 */
import { useEffect, useRef, useState } from 'react'
import type { ChannelMessage } from '../../../agent/types'
import {
  consumeOpenGroupSettings,
  subscribeOpenGroupSettings,
} from '../../../learn/groupSettingsAttention'
import type { GroupChatAgent } from './GroupChatPanel'
import { GroupChatTitle } from './GroupChatTitle'
import { GroupSettingsDrawer, type GroupChatInfo } from './GroupSettingsDrawer'
import { GroupThreadHeader } from './GroupThreadHeader'

export function GroupChatHeader({
  threadRoot,
  threadId,
  rootName,
  commentCount,
  onBack,
  workingAgents,
  agents,
  groupName,
  onRenameGroup,
  groupInfo,
}: {
  threadRoot: ChannelMessage | null
  threadId?: string
  rootName: string
  commentCount: number
  onBack: () => void
  workingAgents: GroupChatAgent[]
  agents: GroupChatAgent[]
  groupName?: string
  onRenameGroup?: (name: string) => void
  groupInfo?: GroupChatInfo
}) {
  const [settingsOpen, setSettingsOpen] = useState(false)
  const threadRootRef = useRef(threadRoot)
  const onBackRef = useRef(onBack)
  useEffect(() => {
    threadRootRef.current = threadRoot
    onBackRef.current = onBack
  })
  const groupId = groupInfo?.groupId
  useEffect(() => {
    if (!groupId) return
    const tryOpen = () => {
      if (!consumeOpenGroupSettings(groupId)) return
      if (threadRootRef.current) onBackRef.current()
      setSettingsOpen(true)
    }
    tryOpen()
    return subscribeOpenGroupSettings(tryOpen)
  }, [groupId])
  return (
    <>
      <div
        data-group-chat-header
        className="pointer-events-none absolute inset-x-0 top-0 z-20 flex items-center gap-2 px-4 py-3"
      >
        {threadRoot ? (
          <GroupThreadHeader
            threadId={threadId}
            rootName={rootName}
            commentCount={commentCount}
            workingAgents={workingAgents}
            onBack={onBack}
          />
        ) : (
          <GroupChatTitle
            agents={agents}
            groupName={groupName}
            workingAgents={workingAgents}
            onOpenSettings={() => setSettingsOpen(true)}
            groupInfo={groupInfo}
          />
        )}
      </div>
      <GroupSettingsDrawer
        open={!threadRoot && settingsOpen}
        onClose={() => setSettingsOpen(false)}
        agents={agents}
        groupName={groupName}
        onRenameGroup={onRenameGroup}
        groupInfo={groupInfo}
      />
    </>
  )
}
