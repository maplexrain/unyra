/**
 * Host ops for the role-layer `api.agent` group.
 *
 * `list` stays the shared read-only roster; `strategies` / `setStrategy` are bound to the
 * calling agent entity, so an agent can only read or change its own strategy. The strategy
 * change goes through the setting bubble pipeline (`api.setting.set` semantics), which also
 * gives the user an editable form in the channel.
 */
import { profileOf } from '../../agent/agentProfile'
import { listRegisteredAgents } from '../../agent/agentListing'
import { createExternalAgentFromSpec } from '../../agent/agentCreation'
import { loadAgentSettings, type AgentSettings } from '../../agent/settings'
import type { AgentListOps, SettingOps } from '../../agent/sandbox/types'
import { AGENT_STRATEGY_SETTING_ID, agentStrategyViewOf } from '../../agent/strategy'

export interface AgentOpsDeps {
  /** Snapshot used by the roster; strategy reads always take the latest settings. */
  settings: AgentSettings
  agentId: string
  setting: SettingOps
}

export function createAgentOps(deps: AgentOpsDeps): AgentListOps {
  return {
    list: () => listRegisteredAgents(deps.settings),
    strategies: () => agentStrategyViewOf(profileOf(loadAgentSettings(), deps.agentId)),
    setStrategy: (selection, description) =>
      deps.setting.set(AGENT_STRATEGY_SETTING_ID, selection as Record<string, unknown>, description),
    ...(deps.agentId === 'creator'
      ? { create: (input: unknown) => createExternalAgentFromSpec(input) }
      : {}),
  }
}