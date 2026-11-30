/**
 * Agent 实体：role 层读写身份、模型、记忆、工作流的唯一对象。
 *
 * 持久化仍分两处（setting.yaml 的 profiles / LearnStore 的 memory），但运行期
 * 不再让调用方各自拼 `profileOf(...)`、`personalMemoryOf(...)`、
 * `workflowsOfAgent(...)`：一律先构造 `AgentEntity`，再读实体上的字段。
 *
 * - `profile` 是用户覆盖层，缺省字段回落到默认名 / 全局模型；
 * - `memory` 是这个实体的长期 + 工作记忆，不再有公共记忆；
 * - `workflows` 是这个实体自己持有的定义（内置规程面 + profile.workflowDefs）。
 */
import {
  DEFAULT_AGENT_AVATAR,
  DEFAULT_AGENT_BIO,
  AGENT_AVATARS,
  agentAvatarIdOf,
  baseVoiceOfAgent,
  defaultAgentNameOf,
  isBuiltinAgentId,
  type AgentProfile,
  type AgentPrompt,
} from './agentProfile'
import { workflowsOfAgent, type WorkflowSettingsLike } from './workflow/registry'
import type { WorkflowDefinition } from './workflow/types'
import type { PersonalMemory } from '../learn/types/memory'

const emptyMemory = (): PersonalMemory => ({ long: [], work: {} })

export class AgentEntity {
  readonly id: string
  readonly profile: AgentProfile
  readonly memory: PersonalMemory
  readonly workflows: WorkflowDefinition[]

  constructor(
    id: string,
    profile: AgentProfile,
    memory: PersonalMemory,
    workflows: WorkflowDefinition[],
  ) {
    this.id = id
    this.profile = profile
    this.memory = memory
    this.workflows = workflows
  }

  get name(): string {
    const fallback = isBuiltinAgentId(this.id)
      ? defaultAgentNameOf(this.id)
      : this.profile.name?.trim() || this.id
    return this.profile.name?.trim() || fallback
  }

  get bio(): string {
    return this.profile.bio?.trim() || (isBuiltinAgentId(this.id) ? DEFAULT_AGENT_BIO[this.id] : '')
  }

  get avatar(): string {
    if (this.profile.avatar?.trim()) {
      const value = this.profile.avatar.trim()
      if (isBuiltinAgentId(this.id)) return value
      // 外部智能体也可以选内置图标款：图标 id 不能当成 assets 相对路径
      if (AGENT_AVATARS.some((avatar) => avatar.id === value)) return value
      // 外部智能体：允许存 `assets/a.png`（相对 agent 目录）或完整的 `agents/<id>/assets/a.png`
      if (value.startsWith('agents/')) return value
      return `agents/${this.id}/${value.replace(/^\/+/, '')}`
    }
    return isBuiltinAgentId(this.id) ? agentAvatarIdOf(this.profile, this.id) || DEFAULT_AGENT_AVATAR[this.id] : 'bot'
  }

  /** 能力面 / 提示词 / 内置工作流复用的基座 role */
  get baseVoice() {
    return baseVoiceOfAgent(this.id, this.profile)
  }

  get workflowIds(): string[] {
    return this.workflows.map((w) => w.id)
  }

  /** 挂在实体上的专属提示词（不是提示词文件） */
  get prompts(): AgentPrompt[] {
    return Array.isArray(this.profile.prompts) ? this.profile.prompts : []
  }

  /** 记忆读写后的下一份实体：同一身份与工作流，只换记忆 */
  withMemory(memory: PersonalMemory): AgentEntity {
    return new AgentEntity(this.id, this.profile, memory, this.workflows)
  }
}

export type AgentEntitySettings = WorkflowSettingsLike

/** 从设置与记忆快照构造实体；不写回任何 store */
export function agentEntityOf(
  settings: AgentEntitySettings,
  id: string,
  memory: PersonalMemory = emptyMemory(),
): AgentEntity {
  return new AgentEntity(id, (settings.profiles?.[id] ?? {}) as AgentProfile, memory, workflowsOfAgent(settings, id))
}

/** 名册顺序：内置 role 逐个构造，供 UI / 群聊遍历 */
export function agentEntitiesOf(settings: AgentEntitySettings, memoryOf: (id: string) => PersonalMemory): AgentEntity[] {
  return Object.keys(settings.profiles ?? {}).map((id) => agentEntityOf(settings, id, memoryOf(id)))
}
