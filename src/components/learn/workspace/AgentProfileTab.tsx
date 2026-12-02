/**
 * **单智能体设置页签**的正文（tab kind = `agentProfile`，按 agent 一枚）。
 *
 * 这里只做一件事：把「这位智能体自己的设置」需要的几路数据从宿主与 agent 设置模块里
 * 取齐，交给 agent-team 的 `AgentSettingsView`（七个分页：身份 / 模型 / 策略 / 记忆 /
 * Execute API / 工作流 / 提示词）。页面本身不认识 store 也不认识页签，是纯展示 + 回调，
 * 所以这一层薄接线单独成文件——塞回 GroupBody 会顶破 1000 行硬上限（见 AGENTS.md）。
 *
 * **与「全局智能体设置」不是一回事**（2026-12-02 用户报过接串）：
 * - 本页 = 单个 agent 的 profile（agent/settings 的 `profiles[agentId]`）：它叫什么、
 *   用什么模型、持有哪个提示词与工作流、自己那份记忆；
 * - 设置页的「全局智能体」分页（components/AgentSettingsPanel）= 跨 agent 的机制：
 *   原生文件权限白名单、提示词文件库、全队记忆总览。
 *
 * 落盘全部经 agent 设置模块（`updateAgentProfile` / `resetAgentProfile` /
 * `saveAgentSettings`），它们会广播订阅——所以本页拿 `subscribeAgentSettings` 取活快照，
 * 改完当场反映到页头头像 / 名字与页签标题（标题在 learn/tabs 里按 profile 现取）。
 */

import { useSyncExternalStore } from 'react'
import type { AgentProfileId } from '../../../agent/agentProfile'
import { profileOf, resetAgentProfile, updateAgentProfile } from '../../../agent/agentProfile'
import { loadAgentSettings, saveAgentSettings, subscribeAgentSettings } from '../../../agent/settings'
import { t } from '../../../i18n'
import { AgentSettingsView } from '../../learn/agent-team/AgentSettingsView'
import type { AgentTeamMode } from '../../learn/agent-team/conversationList'
import { openPromptFileTab } from './agentSlotTabs'
import type { GroupBodyCtx } from './GroupBodyCtx'

export function AgentProfileTab({ ctx, agentId }: { ctx: GroupBodyCtx; agentId: AgentProfileId }) {
  // 活快照：改名 / 换头像 / 恢复默认都要当场反映到页头与页签标题上
  const settings = useSyncExternalStore(subscribeAgentSettings, loadAgentSettings, loadAgentSettings)
  const profile = profileOf(settings, agentId)

  return (
    <AgentSettingsView
      // 外部智能体的 id 不在内置 role 名单里，但这里只把它当「实体 id」用（与提示词页签同一套）
      agentId={agentId as AgentTeamMode}
      profile={profile}
      settings={settings}
      memory={ctx.store.memory ?? { personal: {} }}
      goals={ctx.store.goals}
      activeGoalId={ctx.activeGoalId}
      onMemoryCreate={ctx.memoryCreate}
      onMemoryUpdate={ctx.memoryUpdate}
      onMemoryDelete={ctx.memoryDelete}
      onMemoryClearWork={ctx.memoryClearWork}
      onToast={ctx.onToast}
      onChange={(patch) => {
        updateAgentProfile(agentId, patch)
        ctx.onToast(t('已保存这位智能体的设置'))
      }}
      onReset={() => {
        resetAgentProfile(agentId)
        ctx.onToast(t('已恢复默认，这位智能体跟随全局'))
      }}
      // 提示词文件库是**全局**那份（不在 profile 覆盖里）：改动落回 agent 设置
      promptFiles={settings.promptFiles}
      onPromptFilesChange={(next) => saveAgentSettings({ ...settings, promptFiles: next })}
      onOpenPromptFile={(file) => openPromptFileTab(ctx.openTab, ctx.onToast, agentId, file)}
    />
  )
}
