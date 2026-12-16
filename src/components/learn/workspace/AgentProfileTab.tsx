/**
 * Body of the **single-agent settings tab** (tab kind = `agentProfile`, one per agent).
 *
 * It does one thing: gathers the several data streams this agent's own settings need from the
 * host and the agent settings module, and hands them to agent-team's `AgentSettingsView` (tabs:
 * identity / model / policy / memory / Execute API / MCP / skills / workflow / prompt / content
 * generation notes). The page itself knows neither the store nor the tabs; it is pure display +
 * callback, so this thin wiring lives in its own file — pushing it back into GroupBody would break
 * the 1000-line hard cap (see AGENTS.md).
 *
 * **Not the same as 'global agent settings'** (mixed up once, reported by the user 2026-12-02):
 * - This page = one agent's profile (`profiles[agentId]` in agent/settings): what it is called,
 *   which model it uses, which prompt and workflow it holds, its own memory;
 * - The 'global agents' tab of the settings page (components/AgentSettingsPanel) = cross-agent
 *   mechanisms: native file permission whitelist, prompt file library, whole-team memory overview.
 *
 * Persistence all goes through the agent settings module (`updateAgentProfile` /
 * `resetAgentProfile` / `saveAgentSettings`), which broadcast to subscribers — so this page takes
 * a live snapshot via `subscribeAgentSettings`, and edits reflect at once on the header avatar /
 * name and the tab title (the title is resolved per profile in learn/tabs).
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
  // Live snapshot: renaming / avatar change / reset to default must reflect at once on the header and the tab title
  const settings = useSyncExternalStore(subscribeAgentSettings, loadAgentSettings, loadAgentSettings)
  const profile = profileOf(settings, agentId)

  return (
    <AgentSettingsView
      // An external agent's id is not in the built-in role list, but here it is used only as an entity id (same scheme as the prompt tab)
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
      // The prompt file library is the **global** one (not covered by the profile): edits write back to agent settings
      promptFiles={settings.promptFiles}
      onPromptFilesChange={(next) => saveAgentSettings({ ...settings, promptFiles: next })}
      onOpenPromptFile={(file) => openPromptFileTab(ctx.openTab, ctx.onToast, agentId, file)}
    />
  )
}
