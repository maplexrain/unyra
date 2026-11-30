import { useMemo } from 'react'
import { externalAgentAvatarRel, type ExternalAgentConfig } from '../../../agent/externalAgentStore'
import type { AgentSettings } from '../../../agent/settings'
import { agentAvatarIdOf, bioOf, profileOf } from '../../../agent/agentProfile'
import { AGENT_ROSTER_ORDER } from '../agent-team/agentRoster'

/**
 * 名册与空态共用的显示面：内置声部 + 外部智能体合并成同一份
 * 显示名 / 头像 id / 简介。外部 id 不在内置联合里，运行面按字符串处理。
 */
export function useAgentRosterDisplay(
  agentSettings: AgentSettings,
  externalAgents: ExternalAgentConfig[],
) {
  const agentNames = useMemo(
    () => ({
      ...Object.fromEntries(AGENT_ROSTER_ORDER.map((v) => [v, profileOf(agentSettings, v).name ?? ''])),
      ...Object.fromEntries(
        externalAgents.map((a) => [a.id, profileOf(agentSettings, a.id).name || a.name]),
      ),
    }),
    [agentSettings, externalAgents],
  )

  const agentAvatarIds = useMemo(() => {
    const out: Record<string, string> = Object.fromEntries(
      AGENT_ROSTER_ORDER.map((v) => [v, agentAvatarIdOf(profileOf(agentSettings, v), v)]),
    )
    for (const agent of externalAgents) {
      /*
       * profile 覆盖优先（上传后写的是 `agents/<id>/assets/...`）；
       * 其次读 agent.json 里的 `assets/...`，统一补成用户数据根的相对路径。
       */
      const profileAvatar = profileOf(agentSettings, agent.id).avatar?.trim()
      const rel = profileAvatar
        ? externalAgentAvatarRel(agent.id, profileAvatar)
        : externalAgentAvatarRel(agent.id, agent.avatar)
      if (rel) out[agent.id] = rel
    }
    return out
  }, [agentSettings, externalAgents])

  const agentBios = useMemo(
    () => ({
      ...Object.fromEntries(
        AGENT_ROSTER_ORDER.map((v) => [v, bioOf(profileOf(agentSettings, v), v)]),
      ),
      ...Object.fromEntries(
        externalAgents.map((a) => [a.id, profileOf(agentSettings, a.id).bio || a.bio || '']),
      ),
    }),
    [agentSettings, externalAgents],
  )

  return { agentNames, agentAvatarIds, agentBios }
}
