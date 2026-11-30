/**
 * 聊天副栏的内容宿主：智能体设置 / 交付预览。
 *
 * 这里不做页签化，也不保留历史内容——同一个通道再次打开别的页面时，
 * AgentSlot 直接覆盖 target，React 按 targetKey 重挂当前内容。
 */
import type { LearnStore, TabRef, DocView } from '../../../learn/types'
import type { AgentSettings } from '../../../agent/settings'
import { clearWorkMemories, createMemory, deleteMemory, updateMemory } from '../../../learn/memory'
import { saveAgentSettings } from '../../../agent/settings'
import { profileOf, resetAgentProfile, updateAgentProfile } from '../../../agent/agentProfile'
import { AgentSettingsView } from '../agent-team/AgentSettingsView'
import { openPromptFileTab } from './agentSlotTabs'
import { t } from '../../../i18n'
import type { ChatSideTarget } from '../../agent/panel/chatSidePane'
import { ChatSideDeliveryView } from './ChatSideDeliveryView'

export interface ChatSideContentProps {
  target: ChatSideTarget
  store: LearnStore
  getLatest: () => LearnStore
  set: (next: LearnStore) => void
  agentSettings: AgentSettings
  tutorGoalId: string | null
  openTab: (ref: TabRef, view?: DocView) => void
  onToast: (msg: string) => void
  onClose: () => void
}

export function ChatSideContent({
  target,
  store,
  getLatest,
  set,
  agentSettings,
  tutorGoalId,
  openTab,
  onToast,
  onClose,
}: ChatSideContentProps) {
  if (target.kind === 'agentSettings') {
    const agentId = target.agentId
    return (
      <AgentSettingsView
        agentId={agentId}
        profile={profileOf(agentSettings, agentId)}
        settings={agentSettings}
        memory={store.memory}
        goals={store.goals}
        activeGoalId={tutorGoalId}
        onMemoryCreate={(input) => set(createMemory(getLatest(), input))}
        onMemoryUpdate={(uuid, patch) => set(updateMemory(getLatest(), uuid, patch))}
        onMemoryDelete={(uuid) => set(deleteMemory(getLatest(), uuid))}
        onMemoryClearWork={(goalId) => set(clearWorkMemories(getLatest(), goalId, agentId))}
        onToast={onToast}
        onChange={(patch) => updateAgentProfile(agentId, patch)}
        onReset={() => {
          resetAgentProfile(agentId)
          onToast(t('已恢复默认设置'))
        }}
        onClose={onClose}
        promptFiles={agentSettings.promptFiles}
        onPromptFilesChange={(next) => saveAgentSettings({ ...agentSettings, promptFiles: next })}
        onOpenPromptFile={(file) => openPromptFileTab(openTab, onToast, agentId, file)}
      />
    )
  }

  return (
    <ChatSideDeliveryView
      payload={target.payload}
      store={store}
      onOpenTab={openTab}
      onClose={onClose}
      onToast={onToast}
    />
  )
}
