/**
 * Pure schema + normalization for one agent's configuration.
 *
 * `agent.json` in `users/{uid}/agents/{id}/` is the single source of truth for external agents.
 * The manifest mirrors AgentProfile fields at top level and adds a small `promptFiles` block
 * whose entries are file names relative to that agent's own `prompts/` directory.
 *
 * This module is leaf-level (no settings / external store imports) so both setting.yaml
 * normalization and the external-agent directory store can share exactly one whitelist.
 */
import { REASONING_EFFORTS, type ReasoningEffort } from '../ai/types'
import type { AgentApiAddition, AgentProfile, AgentPrompt } from './agentProfile'
import {
  AGENT_VOICES,
  LEGACY_VOICE_ALIAS,
  type AgentVoice,
} from './agentSchema'
import type { AgentStrategySet } from './strategy'
import { normalizeAgentStrategies, refreshBuiltinStrategies } from './strategy'
import { normalizeWorkflowDefinitions, type WorkflowDefinition } from './workflow/types'
import type { PromptFileOrder } from './promptFiles'

export const EXTERNAL_AGENT_CONFIG_VERSION = 2

export interface ExternalPromptFileConfig {
  /** Layer -> ordered prompt file names inside this agent's prompts/ directory. */
  order?: PromptFileOrder
  /** Layer -> prompt file names that are present but not injected. */
  disabled?: PromptFileOrder
}

/** On-disk shape of `agents/{id}/agent.json` (normalized in memory after reading). */
export interface StoredExternalAgentConfig {
  schemaVersion?: number
  name: string
  bio?: string
  avatar?: string
  createdAt?: number
  updatedAt?: number
  baseRole?: AgentVoice
  providerId?: string
  model?: string
  effort?: ReasoningEffort
  strategies?: AgentStrategySet
  apiAdditions?: AgentApiAddition[]
  prompts?: AgentPrompt[]
  workflowDefs?: WorkflowDefinition[]
  promptFiles?: ExternalPromptFileConfig
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
}

/** Normalize one whitelisted profile record (shared by setting.yaml and external agent.json). */
export function normalizeAgentProfileRecord(value: unknown): AgentProfile | null {
  if (!isRecord(value)) return null
  const rec = value as Partial<AgentProfile> & Record<string, unknown>
  const next: AgentProfile = {}
  // Identity fields store non-empty values: empty string and missing are synonymous (the display side falls back to default name/avatar), not persisted
  if (typeof rec.name === 'string' && rec.name.trim()) next.name = rec.name
  if (typeof rec.avatar === 'string' && rec.avatar.trim()) next.avatar = rec.avatar
  if (typeof rec.bio === 'string' && rec.bio.trim()) next.bio = rec.bio.trim()
  if (rec.external === true) next.external = true
  if (typeof rec.baseRole === 'string') {
    // The old baseRole of retired voices (researcher / fixer) maps to the successor, not silently dropped to "no base"
    const base = (AGENT_VOICES as readonly string[]).includes(rec.baseRole)
      ? (rec.baseRole as AgentVoice)
      : LEGACY_VOICE_ALIAS[rec.baseRole]
    if (base) next.baseRole = base as AgentProfile['baseRole']
  }
  // Entity-specific prompts: do not go through the file library; body and layering persist with the profile directly
  if (Array.isArray(rec.prompts)) {
    const seenIds = new Set<string>()
    const prompts: NonNullable<AgentProfile['prompts']> = []
    for (const item of rec.prompts) {
      if (!isRecord(item)) continue
      const id = typeof item.id === 'string' ? item.id.trim() : ''
      const content = typeof item.content === 'string' ? item.content : ''
      if (!id || seenIds.has(id) || !content.trim()) continue
      seenIds.add(id)
      prompts.push({
        id,
        name: typeof item.name === 'string' && item.name.trim() ? item.name.trim() : 'Exclusive prompts',
        layer: item.layer === 'work' ? 'work' : 'role',
        content,
      })
    }
    if (prompts.length) next.prompts = prompts
  }
  // Workflows hang on the entity directly; there is no more workflowRefs / global workflowRegistry
  const defs = normalizeWorkflowDefinitions(rec.workflowDefs)
  if (defs.length) next.workflowDefs = defs
  // API additions: accept only valid role/work layers and non-empty group names
  if (Array.isArray(rec.apiAdditions)) {
    const seen = new Set<string>()
    const additions: NonNullable<AgentProfile['apiAdditions']> = []
    for (const item of rec.apiAdditions) {
      if (!isRecord(item)) continue
      const group = typeof item.group === 'string' ? item.group.trim() : ''
      const layer = item.layer === 'work' ? 'work' : item.layer === 'role' ? 'role' : null
      if (!layer || !group || group === 'core') continue
      const key = layer + ':' + group
      if (seen.has(key)) continue
      seen.add(key)
      additions.push({ layer, group })
    }
    if (additions.length) next.apiAdditions = additions
  }
  if (typeof rec.providerId === 'string' && rec.providerId.trim()) next.providerId = rec.providerId
  if (typeof rec.model === 'string' && rec.model.trim()) next.model = rec.model
  if (typeof rec.effort === 'string' && REASONING_EFFORTS.includes(rec.effort as ReasoningEffort)) {
    next.effort = rec.effort as ReasoningEffort
  }
  if (rec.strategies !== undefined) {
    const strategies = normalizeAgentStrategies(rec.strategies)
    if (strategies) next.strategies = refreshBuiltinStrategies(strategies)
  }
  return next
}

function normalizedFileName(raw: string, agentId: string): string | null {
  let name = raw.trim()
  if (!name) return null
  if (name.startsWith('agent:')) {
    const prefix = `agent:${agentId}:`
    if (!name.startsWith(prefix)) return null
    name = name.slice(prefix.length).trim()
  } else if (name.startsWith('ext:')) {
    // Cross-directory shared references are copied into the agent directory during migration;
    // they are never persisted as references in agent.json.
    return null
  }
  if (!name || name === '.' || name === '..' || name.startsWith('.') || /[\\/]/.test(name) || name.includes('..')) {
    return null
  }
  if (!/\.(md|xml)$/i.test(name)) return null
  return name
}

function normalizeLayerList(raw: unknown, agentId: string): string[] {
  if (!Array.isArray(raw)) return []
  const out: string[] = []
  for (const item of raw) {
    if (typeof item !== 'string') continue
    const name = normalizedFileName(item, agentId)
    if (name && !out.includes(name)) out.push(name)
  }
  return out
}

/** Normalize the per-agent prompt file order/disable tables (entries are file names, not global ids). */
export function normalizeExternalPromptFiles(raw: unknown, agentId: string): ExternalPromptFileConfig | undefined {
  if (!isRecord(raw)) return undefined
  const rawOrder = isRecord(raw.order) ? raw.order : undefined
  const rawDisabled = isRecord(raw.disabled) ? raw.disabled : undefined
  const order: PromptFileOrder = {}
  const disabled: PromptFileOrder = {}
  if (rawOrder) {
    const role = normalizeLayerList(rawOrder.role, agentId)
    const work = normalizeLayerList(rawOrder.work, agentId)
    if (role.length) order.role = role
    if (work.length) order.work = work
  }
  if (rawDisabled) {
    const role = normalizeLayerList(rawDisabled.role, agentId)
    const work = normalizeLayerList(rawDisabled.work, agentId)
    if (role.length) disabled.role = role
    if (work.length) disabled.work = work
  }
  const out: ExternalPromptFileConfig = {}
  if (order.role || order.work) out.order = order
  if (disabled.role || disabled.work) out.disabled = disabled
  return out.order || out.disabled ? out : undefined
}

/** Normalize an avatar path: external manifest paths are relative to the agent directory (`assets/...`). */
export function normalizeExternalAvatar(agentId: string, raw: unknown): string | undefined {
  if (typeof raw !== 'string') return undefined
  let value = raw.trim().replace(/^\/+/, '')
  if (!value || value.includes('..')) return undefined
  const ownPrefix = `agents/${agentId}/`
  if (value.startsWith('agents/')) {
    if (!value.startsWith(ownPrefix)) return undefined
    value = value.slice(ownPrefix.length)
  }
  return value || undefined
}

export function normalizeExternalAgentConfig(raw: unknown, id: string): StoredExternalAgentConfig {
  const parsed = isRecord(raw) ? raw : {}
  const rawProfile = normalizeAgentProfileRecord(parsed) ?? {}
  const rawName = typeof parsed.name === 'string' ? parsed.name.trim().slice(0, 80) : ''
  const name = rawName || rawProfile.name?.trim().slice(0, 80) || id
  const bioRaw =
    typeof parsed.bio === 'string'
      ? parsed.bio.trim().slice(0, 200)
      : (rawProfile.bio ?? '').trim().slice(0, 200)
  const avatar = normalizeExternalAvatar(
    id,
    typeof parsed.avatar === 'string' ? parsed.avatar : rawProfile.avatar,
  )
  const createdAt =
    typeof parsed.createdAt === 'number' && Number.isFinite(parsed.createdAt) ? parsed.createdAt : undefined
  const updatedAt =
    typeof parsed.updatedAt === 'number' && Number.isFinite(parsed.updatedAt) ? parsed.updatedAt : undefined
  const promptFiles = normalizeExternalPromptFiles(parsed.promptFiles, id)

  const out: StoredExternalAgentConfig = {
    schemaVersion: EXTERNAL_AGENT_CONFIG_VERSION,
    name,
    ...(bioRaw ? { bio: bioRaw } : {}),
    ...(avatar ? { avatar } : {}),
    ...(createdAt !== undefined ? { createdAt } : {}),
    ...(updatedAt !== undefined ? { updatedAt } : {}),
    ...(rawProfile.baseRole ? { baseRole: rawProfile.baseRole } : {}),
    ...(rawProfile.providerId ? { providerId: rawProfile.providerId } : {}),
    ...(rawProfile.model ? { model: rawProfile.model } : {}),
    ...(rawProfile.effort ? { effort: rawProfile.effort } : {}),
    ...(rawProfile.strategies ? { strategies: rawProfile.strategies } : {}),
    ...(rawProfile.apiAdditions ? { apiAdditions: rawProfile.apiAdditions } : {}),
    ...(rawProfile.prompts ? { prompts: rawProfile.prompts } : {}),
    ...(rawProfile.workflowDefs ? { workflowDefs: rawProfile.workflowDefs } : {}),
    ...(promptFiles ? { promptFiles } : {}),
  }
  return out
}

/** Build the runtime AgentProfile view of one external manifest. `external` is implicit by directory. */
export function buildExternalAgentProfile(config: StoredExternalAgentConfig): AgentProfile {
  return {
    name: config.name,
    ...(config.bio ? { bio: config.bio } : {}),
    ...(config.avatar ? { avatar: config.avatar } : {}),
    external: true,
    ...(config.baseRole ? { baseRole: config.baseRole } : {}),
    ...(config.providerId ? { providerId: config.providerId } : {}),
    ...(config.model ? { model: config.model } : {}),
    ...(config.effort ? { effort: config.effort } : {}),
    ...(config.strategies ? { strategies: config.strategies } : {}),
    ...(config.apiAdditions ? { apiAdditions: config.apiAdditions } : {}),
    ...(config.prompts ? { prompts: config.prompts } : {}),
    ...(config.workflowDefs ? { workflowDefs: config.workflowDefs } : {}),
  }
}
