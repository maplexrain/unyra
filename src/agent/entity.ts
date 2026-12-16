/**
 * Agent entity: the single object the role layer reads and writes identity, model, memory, and
 * workflows through.
 *
 * Persistence still lives in two places (profiles in setting.yaml / memory in LearnStore), but
 * at runtime callers no longer piece together `profileOf(...)`, `personalMemoryOf(...)`,
 * `workflowsOfAgent(...)` themselves: construct the `AgentEntity` first, then read fields off
 * the entity.
 *
 * - `profile` is the user override layer; missing fields fall back to the default name /
 *   global model;
 * - `memory` is this entity's long-term + working memory; there is no shared memory anymore;
 * - `workflows` are the definitions this entity holds itself (built-in procedure plane +
 *   profile.workflowDefs).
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
      // External agents can also pick a built-in icon style; the icon id must not be treated as an assets relative path
      if (AGENT_AVATARS.some((avatar) => avatar.id === value)) return value
      // External agent: may store `assets/a.png` (relative to the agent directory) or a full `agents/<id>/assets/a.png`
      if (value.startsWith('agents/')) return value
      return `agents/${this.id}/${value.replace(/^\/+/, '')}`
    }
    return isBuiltinAgentId(this.id) ? agentAvatarIdOf(this.profile, this.id) || DEFAULT_AGENT_AVATAR[this.id] : 'bot'
  }

  /** Base role reused by the capability plane / prompt / built-in workflow */
  get baseVoice() {
    return baseVoiceOfAgent(this.id, this.profile)
  }

  get workflowIds(): string[] {
    return this.workflows.map((w) => w.id)
  }

  /** Dedicated prompts attached to the entity (not prompt files) */
  get prompts(): AgentPrompt[] {
    return Array.isArray(this.profile.prompts) ? this.profile.prompts : []
  }

  /** The next entity after memory read/write: same identity and workflows, only the memory changes */
  withMemory(memory: PersonalMemory): AgentEntity {
    return new AgentEntity(this.id, this.profile, memory, this.workflows)
  }
}

export type AgentEntitySettings = WorkflowSettingsLike

/** Construct the entity from settings and a memory snapshot; does not write back to any store */
export function agentEntityOf(
  settings: AgentEntitySettings,
  id: string,
  memory: PersonalMemory = emptyMemory(),
): AgentEntity {
  return new AgentEntity(id, (settings.profiles?.[id] ?? {}) as AgentProfile, memory, workflowsOfAgent(settings, id))
}

/** Roster order: built-in roles constructed one by one, for UI / group chat traversal */
export function agentEntitiesOf(settings: AgentEntitySettings, memoryOf: (id: string) => PersonalMemory): AgentEntity[] {
  return Object.keys(settings.profiles ?? {}).map((id) => agentEntityOf(settings, id, memoryOf(id)))
}
